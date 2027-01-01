# SalesPilot AI — Meta Facebook Messenger, Instagram Business Messaging ও Groq AI সেটআপ গাইড (বাংলা)

এই গাইডটি অনুসরণ করে আপনি **SalesPilot AI** (`https://www.clusternet.online`)-এর সাথে অফিসিয়াল **Facebook Messenger** ও **Instagram Business Messaging** (Meta Graph API OAuth + Webhook) এবং বিদ্যমান **Groq AI Sales Agent** চালু করতে পারবেন।

> **গুরুত্বপূর্ণ সতর্কতা:** Development Mode-এ শুধুমাত্র আপনার Meta App-এর Roles (Admin / Developer / Tester)-এ যুক্ত অ্যাকাউন্টগুলো দিয়ে পরীক্ষা করা যাবে। সাধারণ গ্রাহকদের (Public SaaS) জন্য Facebook ও Instagram মেসেজিং উন্মুক্ত করতে অবশ্যই Meta **App Review**, **Advanced Access** এবং **Business Verification** সম্পন্ন করতে হবে।
>
> **সত্যতা নীতি (6-Point Live Verification):** কোনো চ্যানেলকেই `Connected` দেখানো হয় না যতক্ষণ না নিচের **৬টি বাধ্যতামূলক শর্তই** পাস করে:
> `OAuth Authorized` · `Token Valid` · `Webhook Verified` · `Webhook Subscribed` · `Messaging Permission Available` · `Sales Agent Active`

---

## ১. Meta Developer App ও Facebook Login কনফিগারেশন
1. [Meta for Developers](https://developers.facebook.com/apps) পোর্টালে লগইন করে **Create App** ক্লিক করুন।
2. Use case হিসেবে **Other → Business** (অথবা **Manage messaging & content on Instagram / Facebook Pages**) নির্বাচন করুন।
3. **Add Product** → **Facebook Login for Business** (অথবা **Facebook Login**) → **Set up** ক্লিক করুন।
4. **Facebook Login → Settings**-এ নিশ্চিত করুন:
   - **Client OAuth login:** `Yes`
   - **Web OAuth login:** `Yes`
   - **Enforce HTTPS:** `Yes`

---

## ২. Valid OAuth Redirect URIs (একক শেয়ার্ড কলব্যাক)
Facebook এবং Instagram দুটি OAuth ফ্লো-ই একই নিরাপদ কলব্যাক URI ব্যবহার করে (HMAC-স্বাক্ষরিত `state`-এ চ্যানেল আলাদা থাকে — কোনো কনফ্লিক্ট নেই)।

**Facebook Login → Settings → Valid OAuth Redirect URIs** বক্সে নিচের URL গুলো হুবহু যোগ করে **Save Changes** ক্লিক করুন:

- **Production URL (Vercel):**
  `https://www.clusternet.online/api/meta/oauth/callback`
- **Development Preview URL:**
  `https://ais-dev-zhwuc4lgeytwj3lpkq3rl2-268607337199.asia-northeast1.run.app/api/meta/oauth/callback`
- **Shared Preview URL:**
  `https://ais-pre-zhwuc4lgeytwj3lpkq3rl2-268607337199.asia-northeast1.run.app/api/meta/oauth/callback`

**App Settings → Basic → App Domains**-এ যুক্ত করুন: `www.clusternet.online`

---

## ৩. Messenger Webhook কনফিগারেশন
1. Meta App Dashboard → **Add Product** → **Messenger** → **Set up** ক্লিক করুন।
2. **Messenger → Settings → Webhooks → Add Callback URL**:
   - **Callback URL (Production):** `https://www.clusternet.online/api/webhooks/messenger`
     *(বিকল্প alias: `https://www.clusternet.online/api/facebook/webhook`)*
   - **Verify Token:** আপনার সার্ভারে/Vercel-এ সেট করা `META_VERIFY_TOKEN`-এর হুবহু মান
3. নিচের **Page Webhook Subscribed Fields** চালু করুন:
   - `messages`
   - `messaging_postbacks`
   - `message_echoes`
   - `message_deliveries`
   - `message_reads`
   - `feed` *(কমেন্ট অটোমেশনের জন্য)*

---

## ৪. Instagram Business Messaging Webhook ও অ্যাকাউন্ট প্রস্তুতি
**পূর্বশর্ত:** প্রতিটি Instagram অ্যাকাউন্ট অবশ্যই **Professional (Business বা Creator)** অ্যাকাউন্ট হতে হবে এবং একটি **Facebook Page**-এর সাথে লিংক করা থাকতে হবে (ব্যক্তিগত Instagram অ্যাকাউন্ট সমর্থিত নয়)।

1. Meta App Dashboard → **Add Product** → **Webhooks** (অথবা **Instagram → API Setup with Facebook Login**)।
2. Webhook object হিসেবে **`Instagram`** নির্বাচন করে **Callback URL** যোগ করুন:
   - **Callback URL (Production):** `https://www.clusternet.online/api/webhooks/instagram`
   - **Verify Token:** একই `META_VERIFY_TOKEN`
3. **Instagram Webhook Subscribed Fields** চালু করুন:
   - `messages`
   - `messaging_postbacks`
   - `message_echoes` *(যদি উপলব্ধ থাকে)*
4. **App Settings → Basic** থেকে `App ID` ও `App Secret` সংগ্রহ করুন।

---

## ৫. প্রয়োজনীয় Meta পারমিশন ও App Review

### Facebook Messenger
| পারমিশন | উদ্দেশ্য | Public SaaS-এ প্রয়োজন |
| :--- | :--- | :--- |
| `public_profile` | ব্যবহারকারীর মৌলিক প্রোফাইল শনাক্তকরণ | Standard |
| `pages_show_list` | পরিচালিত Facebook Page-এর তালিকা আনা | Advanced Access + App Review |
| `pages_read_engagement` | অনুমোদিত পেজের তথ্য ও পোস্ট পড়া | Advanced Access + App Review |
| `pages_manage_metadata` | পেজে Webhook সাবস্ক্রাইব করা | Advanced Access + App Review |
| `pages_messaging` | Messenger মেসেজ গ্রহণ ও রিপ্লাই পাঠানো | Advanced Access + App Review |

*(কমেন্ট অটোমেশনের জন্য অতিরিক্তভাবে `pages_manage_engagement` প্রয়োজন হতে পারে।)*

### Instagram Business Messaging
*(Facebook Page পারমিশনগুলো কখনোই Instagram DM অ্যাক্সেসের বিকল্প হিসেবে ধরা হয় না — আলাদাভাবে নিচের পারমিশনগুলো চাওয়া ও যাচাই করা হয়।)*

| পারমিশন | উদ্দেশ্য | Public SaaS-এ প্রয়োজন |
| :--- | :--- | :--- |
| `instagram_basic` | Facebook Page-এর সাথে লিংককৃত Instagram Professional অ্যাকাউন্ট ও প্রোফাইল পড়া | Advanced Access + App Review |
| `instagram_manage_messages` | Instagram DM গ্রহণ ও অফিসিয়াল Graph API দিয়ে রিপ্লাই পাঠানো | Advanced Access + App Review |
| `pages_show_list` | লিংককৃত Facebook Page শনাক্ত করা | Advanced Access + App Review |
| `pages_read_engagement` | লিংককৃত Page মেটাডেটা পড়া | Advanced Access + App Review |
| `pages_manage_metadata` | Webhook সাবস্ক্রিপশন পরিচালনা | Advanced Access + App Review |

**Public SaaS লাইভ করার ধাপ:**
1. Meta Developer Dashboard → **Business Verification** সম্পন্ন করুন।
2. **App Settings → Basic**-এ Privacy Policy URL, Terms of Service URL, Data Deletion Callback URL ও App Icon যুক্ত করুন।
3. **App Review → Permissions and Features**-এ গিয়ে উপরের প্রতিটি পারমিশনের জন্য **Request Advanced Access** জমা দিন (স্ক্রিন-রেকর্ডিং ডেমোসহ)।
4. অনুমোদন পাওয়ার পর App মোড **Development** থেকে **Live**-এ পরিবর্তন করুন।

---

## ৬. Environment Variables (Vercel ও AI Studio Secrets)
GitHub (`hasan21441/SalesPilotAi`) থেকে Vercel ডিপ্লয়মেন্টে **Project Settings → Environment Variables**-এ নিচের ভেরিয়েবলগুলো যুক্ত করুন (কোনো গোপন কী কখনো `VITE_*` বা Git-এ রাখবেন না):

| ভেরিয়েবল | বাধ্যতামূলক? | বিবরণ |
| :--- | :---: | :--- |
| `GROQ_API_KEY` | হ্যাঁ | বিদ্যমান Groq AI API Key (অ্যাকটিভ কী দিন; 401 হলে `console.groq.com/keys` থেকে নতুন কী প্রতিস্থাপন করুন) |
| `GROQ_MODEL` | হ্যাঁ | `openai/gpt-oss-120b` |
| `META_APP_ID` | হ্যাঁ | Meta App Settings → Basic → App ID |
| `META_APP_SECRET` | হ্যাঁ | Meta App Settings → Basic → App Secret (Webhook HMAC ও OAuth-এর জন্য) |
| `META_VERIFY_TOKEN` | হ্যাঁ | Messenger ও Instagram Webhook Verify Token |
| `META_REDIRECT_URI` | প্রোডাকশনে হ্যাঁ | `https://www.clusternet.online/api/meta/oauth/callback` |
| `META_GRAPH_API_VERSION` | ঐচ্ছিক | ডিফল্ট `v22.0` |
| `META_OAUTH_STATE_SECRET` | হ্যাঁ | OAuth CSRF state স্বাক্ষরের জন্য দীর্ঘ র‍্যান্ডম স্ট্রিং |
| `TOKEN_ENCRYPTION_KEY` | হ্যাঁ | ৩২-বাইট হেক্স/পাসফ্রেজ (Page ও Instagram টোকেন AES-256-GCM এনক্রিপশনের জন্য) |
| `APP_URL` | হ্যাঁ | `https://www.clusternet.online` |
| `FIREBASE_SERVICE_ACCOUNT_JSON` *(বা `FIREBASE_CLIENT_EMAIL` + `FIREBASE_PRIVATE_KEY`)* | প্রোডাকশনে হ্যাঁ | সার্ভার-সাইড Firestore ভল্ট ও ওয়েবহুক ইনজেশনের জন্য |

### নিরাপদ র‍্যান্ডম কী তৈরি (টার্মিনালে):
```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

---

## ৭. নিরাপত্তা আর্কিটেকচার
- Facebook ও Instagram অ্যাক্সেস টোকেন সম্পূর্ণভাবে সার্ভারে **AES-256-GCM** এনক্রিপশনে সংরক্ষিত থাকে (`metaSecrets`, `facebookPageDirectory`, `instagramAccountDirectory`, `metaPendingOAuth` — ক্লায়েন্ট থেকে পড়া/লেখা সম্পূর্ণ নিষিদ্ধ)।
- প্রতিটি OAuth লগইনে HMAC-স্বাক্ষরিত `state` (চ্যানেল আইসোলেশনসহ) এবং `HttpOnly; SameSite=None; Secure` nonce কুকি যাচাই করা হয়।
- প্রতিটি Messenger ও Instagram Webhook POST রিকোয়েস্ট raw body-এর উপর `X-Hub-Signature-256` HMAC-SHA256 দিয়ে যাচাই করা হয়।
- Sales Agent বিদ্যমান **Groq API** (`GROQ_API_KEY`, `GROQ_MODEL=openai/gpt-oss-120b`) ব্যবহার করে **ড্যাশবোর্ডের AI Assistant থেকে সম্পূর্ণ আলাদাভাবে** কাজ করে।
- ২৪ ঘণ্টার স্ট্যান্ডার্ড মেসেজিং উইন্ডো, delivery/read রিসিট ডিডুপ্লিকেশন ও ৩০ মিনিটের Human Takeover উভয় চ্যানেলেই কার্যকর।

---

## ৮. Deployment ও Live Verification চেকলিস্ট
1. পরিবর্তনগুলো `hasan21441/SalesPilotAi` রিপোজিটরিতে Push করুন এবং **Firestore security rules** (`firestore.rules`) Firebase প্রজেক্টে ডিপ্লয় করুন (যাতে `instagram` চ্যানেলের কথোপকথন ও নতুন deny-all কালেকশন রুল কার্যকর হয়)।
2. Vercel ডিপ্লয়মেন্ট শেষে `https://www.clusternet.online/api/health` এবং `/api/status` যাচাই করুন।
3. **Settings → Secrets** ও Vercel-এ অ্যাকটিভ `GROQ_API_KEY`, `META_APP_ID`, `META_APP_SECRET`, `META_VERIFY_TOKEN`, `META_OAUTH_STATE_SECRET`, `TOKEN_ENCRYPTION_KEY`, `APP_URL`, `META_REDIRECT_URI` নিশ্চিত করুন।
4. `/dashboard/pages`-এ গিয়ে আলাদাভাবে **Facebook Page Connect করুন** ও **Instagram Business Connect করুন** পরীক্ষা করুন।
5. **Official Meta OAuth & Webhook Readiness** প্যানেলে ৬টি শর্তের (`OAuth Authorized`, `Token Valid`, `Webhook Verified`, `Webhook Subscribed`, `Messaging Permission Available`, `Sales Agent Active`) প্রতিটি সবুজ হলে চ্যানেল `Connected` হিসেবে দেখানো হবে।
6. একটি টেস্ট অ্যাকাউন্ট থেকে Messenger এবং Instagram DM পাঠিয়ে `/dashboard/conversations` Unified Inbox-এ আগমন, Groq Sales Agent রিপ্লাই, ম্যানুয়াল Human Takeover এবং ২৪ ঘণ্টার উইন্ডো সতর্কতা যাচাই করুন।
