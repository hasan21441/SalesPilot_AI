# SalesPilot AI — Phase 7: Credit Management & Payment Gateway Setup (`BILLING_SETUP.md`)

এই ডকুমেন্টে **SalesPilot AI**-এর ক্রেডিট সিস্টেম, AI রিপ্লাই ক্রেডিট ডিডাকশন, **UddoktaPay** এবং **bKash Tokenized Checkout API** সেটআপ করার সম্পূর্ণ নির্দেশনা দেওয়া হয়েছে।

---

## ১. Firestore বিলিং ডাটাবেস স্ট্রাকচার

| কালেকশন/ডকুমেন্ট পাথ | ক্লায়েন্ট অ্যাক্সেস | সার্ভার অ্যাক্সেস | বিবরণ |
|---|---|---|---|
| `tenants/{tenantId}/billing/credits` | Owner/Admin Read-only | Read/Write (Atomic Transaction) | `availableCredits`, `totalPurchased`, `totalUsed`, `createdAt`, `updatedAt` |
| `tenants/{tenantId}/creditTransactions/{transactionId}` | Owner/Admin Read-only | Append-only (Idempotent) | `type` (`purchase \| deduction \| refund \| adjustment`), `amount`, `balanceBefore`, `balanceAfter`, `referenceId`, `idempotencyKey` |
| `tenants/{tenantId}/payments/{paymentId}` | Owner/Admin Read-only | Read/Write | গেটওয়ে (`uddoktapay \| bkash`), প্যাকেজ, টাকা (BDT), `paymentReference`, `gatewayTransactionId`, `paymentStatus`, `verifiedAt` |
| `tenants/{tenantId}/creditReconciliation/{recId}` | Deny-all | Read/Write | AI রিপ্লাই ডেলিভারির পর কোনো সাময়িক ত্রুটিতে ডিডাকশন ব্যর্থ হলে তার রিকনসিলিয়েশন কিউ |
| `paymentDirectory/{paymentReference}` | Deny-all | Read/Write | ওয়েবহুক/কলব্যাক থেকে নিরাপদে টেন্যান্ট ও পেমেন্ট আইডি শনাক্ত করার সার্ভার ইনডেক্স |
| `systemConfig/creditPackages` | Authenticated Read-only | Read/Write | সার্ভার-নিয়ন্ত্রিত প্যাকেজ A–D মূল্য ও ক্রেডিট সংখ্যা (Super Admin কনফিগারযোগ্য) |

> **গুরুত্বপূর্ণ নিরাপত্তা নীতি:** ব্রাউজার বা ফ্রন্টএন্ড থেকে কোনো অবস্থাতেই ক্রেডিট ব্যালেন্স, লেজার এন্ট্রি বা পেমেন্ট স্ট্যাটাস পরিবর্তন করা যাবে না।

---

## ২. AI রিপ্লাই ক্রেডিট ডিডাকশন ওয়ার্কফ্লো

1. কাস্টমার মেসেজ Meta Messenger Webhook-এ আসে।
2. `pageId` দিয়ে সার্ভার-সাইডে সঠিক `tenantId` শনাক্ত করা হয়।
3. Global AI চালু আছে কিনা এবং 30-মিনিটের Human Takeover সক্রিয় কিনা তা যাচাই করা হয়।
4. **Gemini কল করার আগেই** `tenants/{tenantId}/billing/credits` থেকে ব্যালেন্স চেক করা হয়।
   - ব্যালেন্স `0` হলে AI রিপ্লাই তৈরি বা পাঠানো হয় না; কনভারসেশনটিতে `pauseReason: "insufficient_credits"` সেট করে হিউম্যান সহায়তার জন্য চিহ্নিত করা হয়।
   - হিউম্যান এজেন্টের ম্যানুয়াল রিপ্লাই কোনো অবস্থাতেই বন্ধ হয় না এবং এতে কোনো ক্রেডিট কাটা হয় না।
5. Meta Messenger API সফলভাবে মেসেজ ডেলিভারি গ্রহণ করলেই (`sendResult.ok === true`) অ্যাটমিক Firestore ট্রানজ্যাকশনে ঠিক **১ ক্রেডিট** কাটা হয়।
6. মেসেজ ইভেন্ট (`mid`) ভিত্তিক ইউনিক `idempotencyKey` ব্যবহার করায় ওয়েবহুক রিট্রাই হলেও কখনো ডাবল চার্জ হয় না।
7. যদি AI রিপ্লাই পাঠানোর পর কোনো সাময়িক নেটওয়ার্ক/ডাটাবেস ত্রুটিতে ডিডাকশন ব্যর্থ হয়, তবে `creditReconciliation` কালেকশনে নিরাপদ এন্ট্রি রেখে পরবর্তীতে রিকনসিল করা যায়।

---

## ৩. প্রয়োজনীয় Environment Variables (Settings → Secrets)

সবগুলো ভেরিয়েবল শুধুমাত্র সার্ভার-সাইডে রাখতে হবে (কখনোই `VITE_` বা `NEXT_PUBLIC_` প্রিফিক্স দেবেন না)।

```env
# Firebase Admin SDK (Atomic Firestore transactions এর জন্য আবশ্যক)
FIREBASE_ADMIN_PROJECT_ID=""
FIREBASE_ADMIN_CLIENT_EMAIL=""
FIREBASE_ADMIN_PRIVATE_KEY=""

# UddoktaPay Official API v2
UDDOKTAPAY_API_KEY=""
UDDOKTAPAY_BASE_URL=""          # Sandbox: https://sandbox.uddoktapay.com | Live: আপনার মার্চেন্ট ডোমেইন
UDDOKTAPAY_WEBHOOK_SECRET=""    # ঐচ্ছিক অতিরিক্ত ওয়েবহুক সিক্রেট

# bKash Tokenized Checkout API (v1.2.0-beta)
BKASH_APP_KEY=""
BKASH_APP_SECRET=""
BKASH_USERNAME=""
BKASH_PASSWORD=""
BKASH_BASE_URL=""               # Sandbox: https://tokenized.sandbox.bka.sh/v1.2.0-beta
                                # Production: https://tokenized.pay.bka.sh/v1.2.0-beta
```

---

## ৪. UddoktaPay মার্চেন্ট ও ওয়েবহুক সেটআপ

ব্যবহৃত অফিসিয়াল এন্ডপয়েন্টসমূহ:
- **Initiate Checkout:** `POST {UDDOKTAPAY_BASE_URL}/api/checkout-v2`
- **Verify Payment:** `POST {UDDOKTAPAY_BASE_URL}/api/verify-payment`
- **Authentication Header:** `RT-UDDOKTAPAY-API-KEY`

স্বয়ংক্রিয় কলব্যাক ও ওয়েবহুক URL:
- **Return URL (GET):** `{APP_URL}/api/payments/uddoktapay/return?ref={paymentReference}`
- **Cancel URL:** `{APP_URL}/dashboard/billing?payment=cancelled&ref={paymentReference}`
- **Webhook / IPN URL (POST):** `{APP_URL}/api/webhooks/uddoktapay`

> ওয়েবহুক রিকোয়েস্টে `RT-UDDOKTAPAY-API-KEY` হেডার `timingSafeEqual` দিয়ে যাচাই করার পর পুনরায় সার্ভার-টু-সার্ভার `/api/verify-payment` কল করে পেমেন্ট স্ট্যাটাস, পরিমাণ (BDT) এবং রেফারেন্স মিলিয়ে ক্রেডিট যোগ করা হয়।

---

## ৫. bKash Tokenized Checkout মার্চেন্ট সেটআপ

ব্যবহৃত অফিসিয়াল এন্ডপয়েন্টসমূহ (`v1.2.0-beta`):
- **Grant Token:** `POST {BKASH_BASE_URL}/tokenized/checkout/token/grant`
- **Create Payment:** `POST {BKASH_BASE_URL}/tokenized/checkout/create`
- **Execute Payment:** `POST {BKASH_BASE_URL}/tokenized/checkout/execute`
- **Query Payment Status:** `POST {BKASH_BASE_URL}/tokenized/checkout/payment/status`

স্বয়ংক্রিয় কলব্যাক URL:
- **Callback URL (GET):** `{APP_URL}/api/payments/bkash/callback?ref={paymentReference}`

> `id_token` শুধুমাত্র সার্ভার মেমোরিতে মেয়াদসহ (expiry buffer সহ) ক্যাশ করা হয়; ব্রাউজারে কোনো টোকেন বা মার্চেন্ট পাসওয়ার্ড পাঠানো হয় না।

---

## ৬. স্যান্ডবক্স টেস্টিং নির্দেশনা

1. `APP_URL` অবশ্যই পাবলিক HTTPS URL হতে হবে যাতে পেমেন্ট গেটওয়ে আপনার ওয়েবহুক ও রিটার্ন এন্ডপয়েন্টে পৌঁছাতে পারে।
2. Settings → Secrets-এ `FIREBASE_ADMIN_*` সহ UddoktaPay বা bKash স্যান্ডবক্স ক্রেডেনশিয়াল সেট করুন।
3. সার্ভার রিস্টার্ট করে `/dashboard/billing` পেজে যান।
4. যেকোনো একটি প্যাকেজ (A–D) নির্বাচন করে চেকআউট শুরু করুন।
5. স্যান্ডবক্স পোর্টালে পেমেন্ট সম্পন্ন বা বাতিল করুন।
6. `/dashboard/billing` পেজের **পেমেন্ট ইতিহাস** ও **ক্রেডিট ব্যবহার** ট্যাবে যাচাইকৃত রেকর্ড ও ব্যালেন্স আপডেট দেখুন।

---

## ৭. প্রোডাকশন কনফিগারেশন ও ট্রাবলশুটিং

- **পেমেন্ট শুরু হচ্ছে না (`503 GATEWAY_NOT_CONFIGURED`):** সংশ্লিষ্ট গেটওয়ের সব এনভায়রনমেন্ট ভেরিয়েবল সেট করা আছে কিনা ও সার্ভার রিস্টার্ট হয়েছে কিনা পরীক্ষা করুন।
- **পেমেন্ট সম্পন্ন কিন্তু ক্রেডিট যোগ হয়নি:** `FIREBASE_ADMIN_*` সঠিক আছে কিনা এবং `APP_URL` সঠিক ডোমেইনে পয়েন্ট করছে কিনা দেখুন; বিলিং পেজে পেন্ডিং রো-এর **যাচাই** বাটনে ক্লিক করে পুনরায় সার্ভার-টু-সার্ভার যাচাই চালান।
- **প্রোডাকশনে যাওয়ার আগে:** Firestore Security Rules রিভিউ করুন এবং UddoktaPay ও bKash লাইভ মার্চেন্ট ক্রেডেনশিয়াল দিয়ে অন্তত ১টি ক্ষুদ্র অ্যামাউন্টের লাইভ ট্রানজ্যাকশন টেস্ট করুন।
