// One interface for three AI providers (Anthropic Claude, OpenAI, Google Gemini):
// chat with tool calling, JSON answers, image understanding, image generation and video generation.
// The provider and keys are chosen by the admin in Integrations → AI; keys are stored encrypted.
import { cfg } from '../config-store.js';

export const DEFAULT_MODELS = { anthropic: 'claude-sonnet-5-5', openai: 'gpt-4o-mini', gemini: 'gemini-2.0-flash' };
export const aiConfig = () => { const c = cfg('ai'); return { ...c, model: c.model || DEFAULT_MODELS[c.provider] || '' }; };
export const llmReady = () => { const c = aiConfig(); return c.provider && c.provider !== 'none' && !!c.api_key; };

// AI_PROVIDER_BASE lets a deployment send provider calls through its own proxy (and lets the tests use a local mock)
const BASE = { anthropic: 'https://api.anthropic.com', openai: 'https://api.openai.com', gemini: 'https://generativelanguage.googleapis.com' };
const base = (p) => (process.env.AI_PROVIDER_BASE || BASE[p]).replace(/\/$/, '');

async function post(url, body, headers, timeout = 60000) {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeout) });
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { data = { raw: text }; }
  if (!res.ok) throw new Error(`AI provider error ${res.status}: ${(data.error?.message || data.error || text).toString().slice(0, 300)}`);
  return data;
}

/* ---------------- chat with tools ---------------- */
// messages: [{role:'user'|'assistant', content:string}]; tools: [{name, description, parameters (JSON schema)}]
// runTool(name, args) → result object. Returns { text, toolCalls: [{name, args, result}] }
export async function chatWithTools({ system, messages, tools, runTool, maxSteps = 4 }) {
  const c = aiConfig();
  if (!llmReady()) throw new Error('AI provider is not configured');
  const calls = [];
  if (c.provider === 'anthropic') {
    const msgs = messages.map((m) => ({ role: m.role, content: m.content }));
    for (let step = 0; step < maxSteps; step++) {
      const d = await post(`${base('anthropic')}/v1/messages`, { model: c.model, max_tokens: 1200, system, messages: msgs,
        tools: tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters })) },
      { 'x-api-key': c.api_key, 'anthropic-version': '2023-06-01' });
      const uses = (d.content || []).filter((b) => b.type === 'tool_use');
      if (!uses.length) return { text: (d.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim(), toolCalls: calls };
      msgs.push({ role: 'assistant', content: d.content });
      const results = [];
      for (const u of uses) { const r = await runTool(u.name, u.input || {}); calls.push({ name: u.name, args: u.input, result: r }); results.push({ type: 'tool_result', tool_use_id: u.id, content: JSON.stringify(r).slice(0, 12000) }); }
      msgs.push({ role: 'user', content: results });
    }
  } else if (c.provider === 'openai') {
    const msgs = [{ role: 'system', content: system }, ...messages];
    for (let step = 0; step < maxSteps; step++) {
      const d = await post(`${base('openai')}/v1/chat/completions`, { model: c.model, messages: msgs, tools: tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } })) },
        { Authorization: `Bearer ${c.api_key}` });
      const m = d.choices?.[0]?.message || {};
      if (!m.tool_calls?.length) return { text: (m.content || '').trim(), toolCalls: calls };
      msgs.push(m);
      for (const tc of m.tool_calls) {
        let args = {}; try { args = JSON.parse(tc.function.arguments || '{}'); } catch { /* ignore */ }
        const r = await runTool(tc.function.name, args); calls.push({ name: tc.function.name, args, result: r });
        msgs.push({ role: 'tool', tool_call_id: tc.id, content: JSON.stringify(r).slice(0, 12000) });
      }
    }
  } else if (c.provider === 'gemini') {
    const contents = messages.map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] }));
    for (let step = 0; step < maxSteps; step++) {
      const d = await post(`${base('gemini')}/v1beta/models/${encodeURIComponent(c.model)}:generateContent?key=${encodeURIComponent(c.api_key)}`,
        { systemInstruction: { parts: [{ text: system }] }, contents, tools: [{ functionDeclarations: tools.map((t) => ({ name: t.name, description: t.description, parameters: t.parameters })) }] }, {});
      const parts = d.candidates?.[0]?.content?.parts || [];
      const fcs = parts.filter((p) => p.functionCall);
      if (!fcs.length) return { text: parts.map((p) => p.text || '').join('').trim(), toolCalls: calls };
      contents.push({ role: 'model', parts });
      const resp = [];
      for (const p of fcs) { const r = await runTool(p.functionCall.name, p.functionCall.args || {}); calls.push({ name: p.functionCall.name, args: p.functionCall.args, result: r }); resp.push({ functionResponse: { name: p.functionCall.name, response: { result: r } } }); }
      contents.push({ role: 'user', parts: resp });
    }
  }
  return { text: '', toolCalls: calls };
}

/* ---------------- v1.24: chat with tools, streamed ----------------
   Same contract as chatWithTools, plus onText(delta) which is called as the provider sends the answer.
   Tool steps run normally between streamed steps. */
async function* sse(res) {
  const dec = new TextDecoder(); let buf = '';
  for await (const chunk of res.body) {
    buf += dec.decode(chunk, { stream: true });
    let i;
    while ((i = buf.search(/\r?\n\r?\n/)) >= 0) {
      const block = buf.slice(0, i); buf = buf.slice(i).replace(/^\r?\n\r?\n/, '');
      const data = block.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trimStart()).join('\n');
      if (data) yield data;
    }
  }
  const rest = buf.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trimStart()).join('\n');
  if (rest) yield rest;
}
async function openStream(url, body, headers, timeout = 90000) {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream', ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeout) });
  if (!res.ok) { const t = await res.text(); let m = t; try { const j = JSON.parse(t); m = j.error?.message || j.error || t; } catch { /* plain text */ } throw new Error(`AI provider error ${res.status}: ${String(m).slice(0, 300)}`); }
  return res;
}
const parse = (d) => { try { return JSON.parse(d); } catch { return null; } };

export async function chatWithToolsStream({ system, messages, tools, runTool, onText = () => {}, maxSteps = 4 }) {
  const c = aiConfig();
  if (!llmReady()) throw new Error('AI provider is not configured');
  const calls = []; let all = '';
  const emit = (t) => { if (t) { all += t; onText(t); } };
  if (c.provider === 'anthropic') {
    const msgs = messages.map((m) => ({ role: m.role, content: m.content }));
    for (let step = 0; step < maxSteps; step++) {
      const res = await openStream(`${base('anthropic')}/v1/messages`, { model: c.model, max_tokens: 1200, system, messages: msgs, stream: true,
        tools: tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters })) }, { 'x-api-key': c.api_key, 'anthropic-version': '2023-06-01' });
      const blocks = [];
      for await (const raw of sse(res)) {
        const e = parse(raw); if (!e) continue;
        if (e.type === 'error') throw new Error(`AI provider error: ${e.error?.message || 'stream failed'}`);
        if (e.type === 'content_block_start') blocks[e.index] = e.content_block.type === 'tool_use' ? { type: 'tool_use', id: e.content_block.id, name: e.content_block.name, json: '' } : { type: 'text', text: '' };
        else if (e.type === 'content_block_delta') {
          const b = blocks[e.index]; if (!b) continue;
          if (e.delta.type === 'text_delta') { b.text += e.delta.text; emit(e.delta.text); }
          else if (e.delta.type === 'input_json_delta') b.json += e.delta.partial_json || '';
        }
      }
      const uses = blocks.filter((b) => b && b.type === 'tool_use');
      if (!uses.length) return { text: all.trim(), toolCalls: calls };
      const content = blocks.filter(Boolean).map((b) => (b.type === 'text' ? { type: 'text', text: b.text } : { type: 'tool_use', id: b.id, name: b.name, input: parse(b.json || '{}') || {} }));
      msgs.push({ role: 'assistant', content });
      const results = [];
      for (const u of content.filter((b) => b.type === 'tool_use')) { const r = await runTool(u.name, u.input); calls.push({ name: u.name, args: u.input, result: r }); results.push({ type: 'tool_result', tool_use_id: u.id, content: JSON.stringify(r).slice(0, 12000) }); }
      msgs.push({ role: 'user', content: results });
      if (all && !/\s$/.test(all)) emit('\n\n');
    }
  } else if (c.provider === 'openai') {
    const msgs = [{ role: 'system', content: system }, ...messages];
    for (let step = 0; step < maxSteps; step++) {
      const res = await openStream(`${base('openai')}/v1/chat/completions`, { model: c.model, messages: msgs, stream: true, tools: tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } })) },
        { Authorization: `Bearer ${c.api_key}` });
      let text = ''; const tcs = [];
      for await (const raw of sse(res)) {
        if (raw === '[DONE]') break;
        const e = parse(raw); const d = e?.choices?.[0]?.delta; if (!d) continue;
        if (d.content) { text += d.content; emit(d.content); }
        for (const tc of d.tool_calls || []) {
          const x = (tcs[tc.index ?? 0] ||= { id: '', name: '', args: '' });
          if (tc.id) x.id = tc.id; if (tc.function?.name) x.name += tc.function.name; if (tc.function?.arguments) x.args += tc.function.arguments;
        }
      }
      const list = tcs.filter(Boolean);
      if (!list.length) return { text: all.trim(), toolCalls: calls };
      msgs.push({ role: 'assistant', content: text || null, tool_calls: list.map((x) => ({ id: x.id, type: 'function', function: { name: x.name, arguments: x.args || '{}' } })) });
      for (const x of list) {
        const args = parse(x.args || '{}') || {};
        const r = await runTool(x.name, args); calls.push({ name: x.name, args, result: r });
        msgs.push({ role: 'tool', tool_call_id: x.id, content: JSON.stringify(r).slice(0, 12000) });
      }
      if (all && !/\s$/.test(all)) emit('\n\n');
    }
  } else if (c.provider === 'gemini') {
    const contents = messages.map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] }));
    for (let step = 0; step < maxSteps; step++) {
      const res = await openStream(`${base('gemini')}/v1beta/models/${encodeURIComponent(c.model)}:streamGenerateContent?alt=sse&key=${encodeURIComponent(c.api_key)}`,
        { systemInstruction: { parts: [{ text: system }] }, contents, tools: [{ functionDeclarations: tools.map((t) => ({ name: t.name, description: t.description, parameters: t.parameters })) }] }, {});
      const parts = [];
      for await (const raw of sse(res)) {
        const e = parse(raw);
        for (const p of e?.candidates?.[0]?.content?.parts || []) { parts.push(p); if (p.text) emit(p.text); }
      }
      const fcs = parts.filter((p) => p.functionCall);
      if (!fcs.length) return { text: all.trim(), toolCalls: calls };
      contents.push({ role: 'model', parts });
      const resp = [];
      for (const p of fcs) { const r = await runTool(p.functionCall.name, p.functionCall.args || {}); calls.push({ name: p.functionCall.name, args: p.functionCall.args, result: r }); resp.push({ functionResponse: { name: p.functionCall.name, response: { result: r } } }); }
      contents.push({ role: 'user', parts: resp });
      if (all && !/\s$/.test(all)) emit('\n\n');
    }
  }
  return { text: all.trim(), toolCalls: calls };
}

/* ---------------- one-shot JSON (used by AI Studio to turn a prompt into an edit plan) ---------------- */
export async function llmJson(system, prompt, image = null) {
  const c = aiConfig();
  if (!llmReady()) throw new Error('AI provider is not configured');
  let text = '';
  const sys = system + '\nAnswer with one JSON object only, no other text.';
  if (c.provider === 'anthropic') {
    const content = image ? [{ type: 'image', source: { type: 'base64', media_type: image.mime || 'image/png', data: image.data } }, { type: 'text', text: prompt }] : prompt;
    const d = await post(`${base('anthropic')}/v1/messages`, { model: c.model, max_tokens: 2500, system: sys, messages: [{ role: 'user', content }] }, { 'x-api-key': c.api_key, 'anthropic-version': '2023-06-01' });
    text = (d.content || []).map((b) => b.text || '').join('');
  } else if (c.provider === 'openai') {
    const content = image ? [{ type: 'text', text: prompt }, { type: 'image_url', image_url: { url: `data:${image.mime || 'image/png'};base64,${image.data}` } }] : prompt;
    const d = await post(`${base('openai')}/v1/chat/completions`, { model: c.model, response_format: { type: 'json_object' }, messages: [{ role: 'system', content: sys }, { role: 'user', content }] }, { Authorization: `Bearer ${c.api_key}` });
    text = d.choices?.[0]?.message?.content || '';
  } else if (c.provider === 'gemini') {
    const parts = [{ text: prompt }]; if (image) parts.unshift({ inlineData: { mimeType: image.mime || 'image/png', data: image.data } });
    const d = await post(`${base('gemini')}/v1beta/models/${encodeURIComponent(c.model)}:generateContent?key=${encodeURIComponent(c.api_key)}`,
      { systemInstruction: { parts: [{ text: sys }] }, contents: [{ role: 'user', parts }], generationConfig: { responseMimeType: 'application/json' } }, {});
    text = (d.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('');
  }
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) throw new Error('The AI did not return a usable answer');
  return JSON.parse(m[0]);
}

/* ---------------- image generation ---------------- */
export async function generateImage(prompt, { size = '1024x1024' } = {}) {
  const c = cfg('ai');
  if (!c.image_provider || c.image_provider === 'none' || !c.image_key) throw new Error('Image generation is not configured — add an image AI key in Integrations');
  if (c.image_provider === 'openai') {
    const d = await post('https://api.openai.com/v1/images/generations', { model: c.image_model || 'gpt-image-1', prompt, size, n: 1 }, { Authorization: `Bearer ${c.image_key}` }, 120000);
    const b = d.data?.[0]?.b64_json; if (b) return Buffer.from(b, 'base64');
    const url = d.data?.[0]?.url; if (url) return Buffer.from(await (await fetch(url)).arrayBuffer());
  } else if (c.image_provider === 'stability') {
    const fd = new FormData(); fd.append('prompt', prompt); fd.append('output_format', 'png');
    const res = await fetch('https://api.stability.ai/v2beta/stable-image/generate/core', { method: 'POST', headers: { Authorization: `Bearer ${c.image_key}`, Accept: 'image/*' }, body: fd, signal: AbortSignal.timeout(120000) });
    if (!res.ok) throw new Error(`Image AI error ${res.status}: ${(await res.text()).slice(0, 200)}`);
    return Buffer.from(await res.arrayBuffer());
  } else if (c.image_provider === 'gemini') {
    const model = c.image_model || 'imagen-3.0-generate-002';
    const d = await post(`https://generativelanguage.googleapis.com/v1beta/models/${model}:predict?key=${encodeURIComponent(c.image_key)}`, { instances: [{ prompt }], parameters: { sampleCount: 1 } }, {}, 120000);
    const b = d.predictions?.[0]?.bytesBase64Encoded; if (b) return Buffer.from(b, 'base64');
  }
  throw new Error('The image AI returned no image');
}

/* ---------------- video generation (long-running) ---------------- */
export async function generateVideo(prompt, { aspect = '16:9', imageB64 = null } = {}) {
  const c = cfg('ai');
  if (!c.video_provider || c.video_provider === 'none' || !c.video_key) throw new Error('Video generation is not configured — add a video AI key in Integrations');
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  if (c.video_provider === 'gemini') {
    const model = c.video_model || 'veo-2.0-generate-001';
    const op = await post(`https://generativelanguage.googleapis.com/v1beta/models/${model}:predictLongRunning?key=${encodeURIComponent(c.video_key)}`, { instances: [{ prompt }], parameters: { aspectRatio: aspect } }, {});
    for (let i = 0; i < 60; i++) {
      await sleep(10000);
      const st = await (await fetch(`https://generativelanguage.googleapis.com/v1beta/${op.name}?key=${encodeURIComponent(c.video_key)}`)).json();
      if (st.error) throw new Error(st.error.message || 'Video generation failed');
      if (st.done) {
        const uri = st.response?.generateVideoResponse?.generatedSamples?.[0]?.video?.uri;
        if (!uri) throw new Error('The video AI returned no video');
        return Buffer.from(await (await fetch(uri + (uri.includes('?') ? '&' : '?') + 'key=' + encodeURIComponent(c.video_key))).arrayBuffer());
      }
    }
    throw new Error('Video generation took too long');
  }
  if (c.video_provider === 'runway') {
    if (!imageB64) throw new Error('Runway makes a video from a starting image — choose an image first');
    const task = await post('https://api.dev.runwayml.com/v1/image_to_video', { model: c.video_model || 'gen4_turbo', promptImage: `data:image/png;base64,${imageB64}`, promptText: prompt, ratio: aspect === '9:16' ? '720:1280' : '1280:720', duration: 5 },
      { Authorization: `Bearer ${c.video_key}`, 'X-Runway-Version': '2024-11-06' });
    for (let i = 0; i < 60; i++) {
      await sleep(8000);
      const st = await (await fetch(`https://api.dev.runwayml.com/v1/tasks/${task.id}`, { headers: { Authorization: `Bearer ${c.video_key}`, 'X-Runway-Version': '2024-11-06' } })).json();
      if (st.status === 'FAILED') throw new Error(st.failure || 'Video generation failed');
      if (st.status === 'SUCCEEDED') return Buffer.from(await (await fetch(st.output[0])).arrayBuffer());
    }
    throw new Error('Video generation took too long');
  }
  throw new Error('Unknown video provider');
}
