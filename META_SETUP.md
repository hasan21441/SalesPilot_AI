# SalesPilot AI — Meta Facebook OAuth, Messenger Webhook ও Groq AI সেটআপ গাইড (বাংলা)

এই গাইডটি অনুসরণ করে আপনি **SalesPilot AI** (`https://www.clusternet.online`)-এর সাথে আসল **Facebook Login (OAuth)**, **একাধিক Facebook Page Connection**, **Messenger Webhook**, এবং বিদ্যমান **Groq AI Sales Agent** চালু করতে পারবেন।

> **গুরুত্বপূর্ণ সতর্কতা:** Development Mode-এ শুধুমাত্র আপনার Meta App-এর Roles (Admin / Developer / Tester)-এ যুক্ত অ্যাকাউন্টগুলো দিয়ে পরীক্ষা করা যাবে। সাধারণ গ্রাহকদের (Public SaaS) জন্য Facebook Page সংযোগ ও Messenger অটো-রিপ্লাই উন্মুক্ত করতে অবশ্যই Meta **App Review**, **Advanced Access** এবং প্রয়োজনে **Business Verification** সম্পন্ন করতে হবে।

---

## ১. Meta Developer App তৈরি ও Facebook Login কনফিগারেশন
1. [Meta for Developers](https://developers.facebook.com/apps) পোর্টালে লগইন করে **Create App** ক্লিক করুন।
2. Use case হিসেবে **Other → Business** (অথবা **Manage messaging & content on Instagram/Facebook Pages**) নির্বাচন করুন।
3. **Add Product** → **Facebook Login for Business** (অথবা **Facebook Login**) → **Set up** ক্লিক করুন।
4. **Facebook Login → Settings**-এ নিশ্চিত করুন:
   - **Client OAuth login:** `Yes`
   - **Web OAuth login:** `Yes`
   - **Enforce HTTPS:** `Yes`

---

## ২. Valid OAuth Redirect URIs যুক্ত করা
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
3. নিচের **Webhook Subscribed Fields** চালু করুন:
   - `messages`
   - `messaging_postbacks`
   - `message_echoes`
   - `feed` *(কমেন্ট অটোমেশনের জন্য)*
4. **App Settings → Basic** থেকে `App ID` ও `App Secret` সংগ্রহ করুন।

---

## ৪. প্রয়োজনীয় Facebook পারমিশন ও App Review
| পারমিশন | উদ্দেশ্য | Public SaaS-এ প্রয়োজন |
| :--- | :--- | :--- |
| `public_profile` | ব্যবহারকারীর মৌলিক প্রোফাইল শনাক্তকরণ | Standard |
| `pages_show_list` | ব্যবহারকারী যেসব Facebook Page পরিচালনা করেন তার তালিকা আনা | Advanced Access + App Review |
| `pages_read_engagement` | অনুমোদিত পেজের তথ্য ও পোস্ট এনগেজমেন্ট পড়া | Advanced Access + App Review |
| `pages_manage_metadata` | পেজে Messenger Webhook স্বয়ংক্রিয়ভাবে সাবস্ক্রাইব করা | Advanced Access + App Review |
| `pages_messaging` | কাস্টমারকে Messenger রিপ্লাই পাঠানো ও মেসেজ গ্রহণ | Advanced Access + App Review |

*(কমেন্ট অটোমেশনের জন্য অতিরিক্তভাবে `pages_manage_engagement` প্রয়োজন হতে পারে।)*

**Public SaaS লাইভ করার ধাপ:**
1. Meta Developer Dashboard → **Business Verification** সম্পন্ন করুন।
2. **App Settings → Basic**-এ Privacy Policy URL, Terms of Service URL, Data Deletion Callback URL ও App Icon যুক্ত করুন।
3. **App Review → Permissions and Features**-এ গিয়ে উপরের পারমিশনগুলোর জন্য **Request Advanced Access** জমা দিন (স্ক্রিন-রেকর্ডিং ডেমোসহ)।
4. অনুমোদন পাওয়ার পর App মোড **Development** থেকে **Live**-এ পরিবর্তন করুন।

---

## ৫. Environment Variables (Vercel ও AI Studio Secrets)
GitHub (`hasan21441/SalesPilotAi`) থেকে Vercel ডিপ্লয়মেন্টে **Project Settings → Environment Variables**-এ নিচের ভেরিয়েবলগুলো যুক্ত করুন (কোনো গোপন কী কখনো `VITE_*` বা Git-এ রাখবেন না):

| ভেরিয়েবল | বাধ্যতামূলক? | বিবরণ |
| :--- | :---: | :--- |
| `GROQ_API_KEY` | হ্যাঁ | বিদ্যমান Groq AI API Key (নতুন কোনো AI provider প্রয়োজন নেই) |
| `GROQ_MODEL` | হ্যাঁ | `openai/gpt-oss-120b` |
| `META_APP_ID` | হ্যাঁ | Meta App Settings → Basic → App ID |
| `META_APP_SECRET` | হ্যাঁ | Meta App Settings → Basic → App Secret (Webhook HMAC ও OAuth-এর জন্য) |
| `META_VERIFY_TOKEN` | হ্যাঁ | Messenger Webhook Verify Token (নিজে তৈরি করা র‍্যান্ডম স্ট্রিং) |
| `META_REDIRECT_URI` | প্রোডাকশনে হ্যাঁ | `https://www.clusternet.online/api/meta/oauth/callback` |
| `META_GRAPH_API_VERSION` | ঐচ্ছিক | ডিফল্ট `v22.0` |
| `META_OAUTH_STATE_SECRET` | হ্যাঁ | OAuth CSRF state স্বাক্ষরের জন্য দীর্ঘ র‍্যান্ডম স্ট্রিং |
| `TOKEN_ENCRYPTION_KEY` | হ্যাঁ | ৩২-বাইট হেক্স/পাসফ্রেজ (Page টোকেন AES-256-GCM এনক্রিপশনের জন্য) |
| `APP_URL` | হ্যাঁ | `https://www.clusternet.online` |
| `FIREBASE_SERVICE_ACCOUNT_JSON` *(বা `FIREBASE_CLIENT_EMAIL` + `FIREBASE_PRIVATE_KEY`)* | প্রোডাকশনে হ্যাঁ | সার্ভার-সাইড Firestore ভল্ট, ওয়েবহুক ইনজেশন ও মাল্টি-পেজ সেটিংসের জন্য |

### নিরাপদ র‍্যান্ডম কী তৈরি (টার্মিনালে):
```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

---

## ৬. নিরাপত্তা আর্কিটেকচার
- সকল Facebook Page Access Token সার্ভারে **AES-256-GCM** এনক্রিপশনে সংরক্ষিত থাকে (`facebookPageDirectory` ও `metaSecrets` — ক্লায়েন্ট থেকে সরাসরি পড়া/লেখা সম্পূর্ণ বন্ধ)।
- প্রতিটি OAuth লগইনে HMAC-স্বাক্ষরিত `state` এবং `HttpOnly; SameSite=None; Secure` nonce কুকি যাচাই করা হয়।
- প্রতিটি Messenger Webhook POST রিকোয়েস্ট raw body-এর উপর `X-Hub-Signature-256` HMAC-SHA256 দিয়ে যাচাই করা হয়।
- প্রতিটি API রুটে `verifyFirebaseBearerToken` + `resolveTrustedTenantId` দিয়ে মাল্টি-টেন্যান্ট আইসোলেশন (`ownerId == uid`) নিশ্চিত করা হয়।
- SalesPilot AI শুধুমাত্র বিদ্যমান **Groq API** (`GROQ_API_KEY`, `GROQ_MODEL=openai/gpt-oss-120b`) ব্যবহার করে এবং অর্ডার তৈরিতে বাস্তব Firestore ক্যাটালগের দাম/স্টক যাচাই ও `customerConfirmed` বাধ্যতামূলক রাখে।

---

## ৭. GitHub Push ও Vercel Live Test চেকলিস্ট
1. পরিবর্তনগুলো `hasan21441/SalesPilotAi` রিপোজিটরিতে Push করুন এবং Vercel-এ প্রোডাকশন ডিপ্লয়মেন্ট সম্পন্ন হতে দিন।
2. `https://www.clusternet.online/api/health` এবং `/api/status` খুলে সার্ভার সচল নিশ্চিত করুন।
3. **Meta App Roles**-এ থাকা Facebook অ্যাকাউন্ট দিয়ে `/dashboard/pages`-এ লগইন করে **“Facebook Page Connect করুন”** বাটনে ক্লিক করুন।
4. এক বা একাধিক পেজ নির্বাচন করে সংযোগ করুন। যাচাই করুন:
   - Page Name, ID, ছবি, স্ট্যাটাস, মোট চ্যাট ও অপঠিত সংখ্যা ঠিকমতো দেখাচ্ছে।
   - প্রতিটি পেজের **AI অটো-রিপ্লাই** টগল আলাদাভাবে চালু/বন্ধ হচ্ছে এবং রিফ্রেশের পরও বজায় থাকছে।
   - **AI সেটিংস** মোডালে কাস্টম নির্দেশনা ও `autoReplyDelaySec` সংরক্ষিত হচ্ছে।
   - **টোকেন যাচাই**, **পুনরায় সংযোগ**, এবং **ডিসকানেক্ট** কাজ করছে।
5. সংযুক্ত পেজে একটি টেস্ট Facebook অ্যাকাউন্ট থেকে Messenger-এ মেসেজ পাঠান:
   - `/dashboard/conversations` Unified Inbox-এ আসল পেজের নামসহ মেসেজটি আসছে এবং পেজ ফিল্টার ড্রপডাউনে কাজ করছে।
   - AI সক্রিয় থাকলে Groq (`openai/gpt-oss-120b`) ক্যাটালগের আসল দাম ও স্টক অনুযায়ী উত্তর পাঠাচ্ছে।
   - ম্যানুয়াল রিপ্লাই পাঠালে ৩০ মিনিটের **Human Takeover** চালু হচ্ছে এবং AI চুপ থাকছে।
   - ২৪ ঘণ্টার বেশি পুরনো থ্রেডে সতর্কবার্তা দেখাচ্ছে।
