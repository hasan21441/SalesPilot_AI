# SalesPilot AI — Meta Facebook OAuth সেটআপ গাইড (বাংলা)

এই গাইডটি অনুসরণ করে আপনি **SalesPilot AI**-এর সাথে আসল **Facebook Login (OAuth)** এবং **Facebook Page Connection** চালু করতে পারবেন।

> **গুরুত্বপূর্ণ সতর্কতা:** Development Mode-এ শুধুমাত্র আপনার Meta App-এর Roles (Admin / Developer / Tester)-এ যুক্ত অ্যাকাউন্টগুলো দিয়ে পরীক্ষা করা যাবে। সাধারণ গ্রাহকদের (Public SaaS) জন্য Facebook Page সংযোগ উন্মুক্ত করতে অবশ্যই Meta **App Review** ও **Advanced Access** অনুমোদন নিতে হবে।

---

## ১. Meta Developer App তৈরি করা
1. ব্রাউজারে [Meta for Developers](https://developers.facebook.com/apps) পোর্টালে লগইন করুন।
2. **Create App** বাটনে ক্লিক করুন।
3. Use case হিসেবে **Other → Business** (অথবা **Manage messaging & content on Instagram/Facebook Pages** / Business login) নির্বাচন করুন।
4. App-এর নাম লিখুন (যেমন: `SalesPilot AI`), আপনার ইমেইল দিন এবং App তৈরি সম্পন্ন করুন।

---

## ২. Facebook Login / OAuth কনফিগারেশন
1. App Dashboard থেকে **Add Product** → **Facebook Login for Business** (অথবা **Facebook Login**) → **Set up** ক্লিক করুন।
2. বাম মেনু থেকে **Facebook Login → Settings** খুলুন।
3. নিচের সেটিংসগুলো চালু রাখুন:
   - **Client OAuth login:** `Yes`
   - **Web OAuth login:** `Yes`
   - **Enforce HTTPS:** `Yes`

---

## ৩. Valid OAuth Redirect URIs যুক্ত করা
**Valid OAuth Redirect URIs** বক্সে আপনার নিচের দুটি আসল URL হুবহু যোগ করে **Save Changes** ক্লিক করুন:

- **Development URL:**
  `https://ais-dev-zhwuc4lgeytwj3lpkq3rl2-268607337199.asia-northeast1.run.app/api/meta/oauth/callback`
- **Shared / Deployed URL:**
  `https://ais-pre-zhwuc4lgeytwj3lpkq3rl2-268607337199.asia-northeast1.run.app/api/meta/oauth/callback`

> ভবিষ্যতে কাস্টম প্রোডাকশন ডোমেইন যুক্ত করলে `https://yourdomain.com/api/meta/oauth/callback` URL-টিও এখানে যুক্ত করবেন এবং App Settings → Basic → App Domains-এ ডোমেইনটি লিখবেন।

---

## ৪. প্রয়োজনীয় Facebook পারমিশন (Phase 4)
SalesPilot AI শুধুমাত্র প্রয়োজনীয় নিচের পারমিশনগুলো চায় (অতিরিক্ত পারমিশন চাওয়া হয় না):

| পারমিশন | উদ্দেশ্য |
| :--- | :--- |
| `public_profile` | ব্যবহারকারীর মৌলিক প্রোফাইল শনাক্তকরণ |
| `pages_show_list` | ব্যবহারকারী যেসব Facebook Page পরিচালনা করেন তার তালিকা আনা |
| `pages_read_engagement` | অনুমোদিত পেজের মৌলিক তথ্য ও এনগেজমেন্ট পড়া |
| `pages_manage_metadata` | ভবিষ্যৎ Phase 5 Messenger Webhook সাবস্ক্রিপশনের প্রস্তুতি |
| `pages_messaging` | ভবিষ্যৎ Phase 5 Messenger অটো-রিপ্লাইয়ের প্রস্তুতি |

*(কমেন্ট অটোমেশনের জন্য অতিরিক্ত পারমিশন Phase 6-এ যোগ করা হবে।)*

---

## ৫. Meta App ID ও App Secret সংগ্রহ
1. বাম মেনু থেকে **App Settings → Basic**-এ যান।
2. **App ID** এবং **App Secret** (Show বাটনে ক্লিক করে) কপি করুন।
3. **সতর্কতা:** কখনোই `META_APP_SECRET` বা Page Access Token ফ্রন্টএন্ড কোড (`VITE_*`) বা Git রিপোজিটরিতে রাখবেন না।

---

## ৬. Environment Variables কনফিগারেশন
AI Studio-এর **Settings → Secrets** প্যানেলে (অথবা আপনার সার্ভার এনভায়রনমেন্টে) নিচের ভেরিয়েবলগুলো যুক্ত করুন:

```env
META_APP_ID="আপনার_Meta_App_ID"
META_APP_SECRET="আপনার_Meta_App_Secret"
META_REDIRECT_URI=""  # খালি রাখলে স্বয়ংক্রিয়ভাবে APP_URL + /api/meta/oauth/callback ব্যবহার হবে
META_GRAPH_API_VERSION="v22.0"
META_OAUTH_STATE_SECRET="একটি_দীর্ঘ_র‍্যান্ডম_গোপন_স্ট্রিং"
TOKEN_ENCRYPTION_KEY="কমপক্ষে_৩২_অক্ষরের_র‍্যান্ডম_হেক্স_বা_পাসফ্রেজ"
```

### নিরাপদ `TOKEN_ENCRYPTION_KEY` তৈরি করার নিয়ম (টার্মিনালে):
```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

---

## ৭. Development Mode-এ পরীক্ষা করা
1. Meta App Dashboard → **App Roles → Roles**-এ যান এবং আপনার নিজের Facebook অ্যাকাউন্টটি **Administrator / Developer / Tester** হিসেবে যুক্ত নিশ্চিত করুন।
2. SalesPilot AI-এ লগইন করে `/dashboard/pages` পেজে যান।
3. **“Facebook Page Connect করুন”** বাটনে ক্লিক করুন।
4. পপআপ উইন্ডোতে Facebook লগইন করুন এবং সব পারমিশন অনুমোদন করুন।
5. আপনার পরিচালিত পেজগুলো দেখাবে — এক বা একাধিক পেজ নির্বাচন করে **“নির্বাচিত পেজগুলো সংযুক্ত করুন”** ক্লিক করুন।
6. পেজ সংযোগের পর **“টোকেন যাচাই করুন”** ও **“ডিসকানেক্ট”** বাটন পরীক্ষা করুন।

*(মনে রাখবেন: AI Studio preview-তে ব্রাউজার যদি থার্ড-পার্টি কুকি ব্লক করে (যেমন Incognito / Safari ITP), তাহলে সাধারণ ব্রাউজার প্রোফাইলে পরীক্ষা করুন।)*

---

## ৮. Advanced Access ও App Review (Public SaaS-এর জন্য)
সাধারণ ব্যবহারকারীদের জন্য SalesPilot AI চালু করতে হলে:
1. Meta Developer Dashboard → **Business Verification** সম্পন্ন করুন।
2. **App Settings → Basic**-এ Privacy Policy URL, Terms of Service URL, Data Deletion Callback URL এবং App Icon যুক্ত করুন।
3. **App Review → Permissions and Features**-এ গিয়ে `pages_show_list`, `pages_read_engagement`, `pages_manage_metadata` এবং `pages_messaging`-এর জন্য **Request Advanced Access** জমা দিন।
4. প্রতিটি পারমিশনের জন্য স্পষ্ট স্ক্রিন-রেকর্ডিং ডেমো ও ব্যবহারের উদ্দেশ্য ব্যাখ্যা করুন।
5. অনুমোদন পাওয়ার পর App মোড **Development** থেকে **Live**-এ পরিবর্তন করুন।

---

## ৯. প্রোডাকশন ডোমেইন ও নিরাপত্তা নোট
- প্রোডাকশন সার্ভারে HTTPS বাধ্যতামূলক রাখুন।
- `META_REDIRECT_URI` ও `APP_URL` প্রোডাকশন ডোমেইনের সাথে হুবহু মিল রাখুন।
- বর্তমান Express সার্ভার পেজ টোকেনগুলোকে **AES-256-GCM** এনক্রিপশনে সার্ভার-সাইড ফাইল ভল্টে (`.data/meta-token-vault.json`, permission `0600`) রাখে। মাল্টি-ইনস্ট্যান্স প্রোডাকশন ডিপ্লয়মেন্টে (যেমন Cloud Run একাধিক কন্টেইনারে) স্থায়ী ডাটাবেস/Secret Manager অথবা আপগ্রেডেড Firebase প্রজেক্টে `firebase-admin`-ভিত্তিক `metaSecrets` কালেকশন ব্যবহার করার পরামর্শ দেওয়া হলো।
- লাইভ করার আগে `firestore.rules` অবশ্যই পুনরায় রিভিউ ও টেস্ট করে নিন।
