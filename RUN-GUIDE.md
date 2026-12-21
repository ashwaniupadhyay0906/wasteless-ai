# WasteLess AI — run karne ka tarika (WAI v1.24)

This guide is in Hinglish. The commands are the same on every system.

---

## 1. Pehle ye install karo (sirf ek baar)

| Cheez | Version | Kahan se | Zaroori? |
|---|---|---|---|
| **Node.js** | 22.13 ya naya | https://nodejs.org (LTS) | Haan |
| **Python** | 3.10 ya naya | https://www.python.org/downloads/ (Windows par *"Add python.exe to PATH"* tick karo) | Sirf AI service (Python forecasts, AI Studio, logo tools) ke liye. Iske bina bhi website chalti hai. |

Check karo:

```bash
node -v      # v22.13.0 ya usse upar aana chahiye
python --version   # (Mac/Linux par: python3 --version)
```

> `npm install` chalane ki **zaroorat nahi** hai. Server ki saari cheezein zip ke andar hain, aur dashboard pehle se build hai.

---

## 2. Zip kholo

`WAI-v1.24.zip` ko kisi folder me unzip karo, jaise `C:\WasteLess` ya `~/wasteless`.
Terminal (Windows: Command Prompt / PowerShell) usi folder me kholo:

```bash
cd path/to/wasteless-ai-folder
```

---

## 3. Sabse aasaan: Windows par double-click

`start-windows.bat` par double-click karo.
- Pehli baar ye AI service install karega (kuch minute lagte hain, internet chahiye).
- Phir website, dashboards aur AI service ek saath chalu ho jaate hain.

Pehla admin banane ke liye step 4.2 ek baar chalao (bat file band karke, ya naye terminal me).

---

## 4. Kisi bhi system par, step by step

### 4.1 AI service (ek baar, optional)
```bash
npm run setup-ai
```
Isse `ai-service/.venv` banta hai. Agar Python nahi hai to ye step chhod do. Forecast tab built-in JavaScript model se chalega.

### 4.2 Pehla admin banao (ek baar)
```bash
npm run create-admin -- --email aapka@email.com --password "Mazboot-Password1" --name "Aapka Naam"
```
- Password kam se kam 8 characters ka ho.
- Isi command ko dobara chalane se usi email ka password reset ho jaata hai.

### 4.3 Chalu karo (har baar)
```bash
npm start
```

Terminal me `WasteLess AI running at http://localhost:3000` dikhega. AI service setup hai to `AI service running` bhi dikhega.

| Kya kholna hai | Address |
|---|---|
| Website (landing page, donate, register) | http://localhost:3000 |
| **Admin sign-in** (landing page par link nahi hai) | http://localhost:3000/admin |
| Kitchen / NGO panel (login ke baad) | http://localhost:3000/app |

**Band karna:** terminal me `Ctrl + C`.

---

## 5. Live server (production) ke liye `.env` file

Local computer par `.env` ke bina bhi chalta hai. Server par chalane ke liye:

1. `.env.example` ko copy karke `.env` naam do.
2. **`JWT_SECRET` zaroor badlo.** `NODE_ENV=production` me `change-me` ke saath server start nahi hoga. Naya secret banane ke liye:
   ```bash
   node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
   ```
   ⚠️ Ek baar set karne ke baad ise **mat badlo**. Admin → Integrations me save ki hui saari keys isi se encrypted hain.
3. `PUBLIC_URL=https://aapka-domain.com` set karo (password-reset links aur Google sign-in ke liye).
4. `npm run create-admin ...` aur phir `npm start`.

**Docker se:** `.env` banao, phir `docker compose up -d` chalao. Ye website aur AI service dono chalata hai, aur data `wasteless-data` volume me rehta hai.

---

## 6. Optional cheezein (keys / files aap doge tab chalengi)

Ye sab Admin panel me set hoti hain: **Admin → Integrations**. Har jagah **Send test** ya **Test** button hai. Jab tak test pass na ho, app inhe "Not set up" hi dikhata hai.

| Feature | Kya chahiye |
|---|---|
| AI assistant ke smart jawab (likhte-likhte, streaming) | Integrations → AI: provider (Anthropic / OpenAI / Gemini) + API key. Key ke bina built-in jawab aate hain. |
| Email (password reset code, alerts) | Integrations → Email: SMTP. Gmail: `smtp.gmail.com`, port `587`, app password. |
| SMS / WhatsApp | Integrations → SMS / WhatsApp ki details |
| Razorpay payments | Integrations → Razorpay keys |
| Google se admin sign-in | Google OAuth client id + secret, aur `.env` me `PUBLIC_URL`. Iske baad hi sign-in page par Google button dikhta hai. |
| **Login history me shehar / desh** | Neeche dekho |

### Login history me shehar (city) kaise dikhega
Do me se koi ek tarika:

1. **Free IP-to-city file (sabse aasaan):**
   - DB-IP ki *"IP to City Lite"* file (`.mmdb`, free, CC BY 4.0) https://db-ip.com/db/download/ip-to-city-lite se download karo.
   - Use `data/geoip-city.mmdb` naam se rakho, ya `.env` me `GEOIP_DB=/poora/path/file.mmdb` likho.
   - Server restart karo. MaxMind ki *GeoLite2 City* `.mmdb` file bhi chalti hai.
2. **Cloudflare / Vercel / CloudFront ke peeche ho to:** `.env` me `GEO_HEADERS=on` likho.
   - ⚠️ Ise tabhi on karo jab site sach me in me se kisi ke peeche ho, warna koi bhi nakli shehar bhej sakta hai.

Dono me se kuch nahi hai to login history me **"Location pata nahi"** dikhega. App andaza nahi lagata. Local network (192.168.x.x, 127.0.0.1) wale logins "Local network" dikhte hain.

---

## 7. Purane version se upgrade

Naye version ko **usi `data/` folder** ke saath chalao, yaani purana `data` folder naye folder me copy kar do.
- Naye tables aur columns apne aap jud jaate hain. Koi data delete nahi hota.
- `.env` file bhi purani hi rakho, khaaskar `JWT_SECRET`.

---

## 8. Kuch problem aaye to

| Problem | Hal |
|---|---|
| `node: command not found` / purana version | Node.js 22.13+ install karo, terminal band karke dobara kholo |
| `Port 3000 already in use` | Purana server band karo, ya `.env` me `PORT=3001` likho |
| `JWT_SECRET must be set...` | Step 5.2 dekho (`.env` me lamba random secret) |
| AI service start nahi hui | `npm run setup-ai` dobara chalao (Python 3.10+ aur internet chahiye). Iske bina bhi website chalti hai. |
| Admin password bhool gaye | `npm run create-admin -- --email ... --password "..."` se reset karo |
| Tests chalane hain | `npm test` (throw-away database par chalte hain, aapke data ko nahi chhoote) |

Aur jaankari ke liye `README.md` dekho.
