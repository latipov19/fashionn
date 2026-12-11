# VYBEVERSE: gibrid AI + 3D try-on yoʻl xaritasi

Sana: 2026-12-11. Asos: [texnik audit](VYBEVERSE_TECHNICAL_AUDIT.md). **Holat: 1-bosqich kodi tayyor, loyiha egasining haqiqiy kamerada koʻrishi qoldi. Keyingisi: 2.1.**

## 1. Ish tartibi

- Ish 19 ta qadamga boʻlingan. Har qadam taxminan 400 qatordan oshmaydi.
- Har qadam oxirida typecheck, lint va testlar oʻtadi, keyin tayyor commit va push buyrugʻi beriladi. Push'ni loyiha egasi qiladi.
- Ish `main` da boradi. 1-bosqich boshida hozirgi holatga `try-on-v1` tegi qoʻyiladi, shunda istalgan payt qaytish mumkin.
- Ustuvorlik: toʻgʻrilik > barqarorlik > realizm > tezlik > bezak.

## 2. Hozirgi holat va maqsad

| | Hozir | Maqsad |
| --- | --- | --- |
| **A: Jonli 3D** | ishlaydi, lekin yassi va orqada qoladi | matosi, choki va burmasi koʻrinadigan kiyim, harakatga yopishgan |
| **B: AI surat** | kod bor, kalit yoʻq | FASHN orqali bitta suratdan realistik natija |
| **C: Kuzatuv** | asosiy oqimda, 112 ms kechikish | alohida oqimda (Web Worker), 40 ms dan kam |
| **Gibrid rejim** | yoʻq | bitta tugma bilan A ↔ B, mahsulot va rang saqlanadi |

A va B har doim alohida nomlanadi: AI surat hech qachon "jonli 3D" deb koʻrsatilmaydi.

## 3. Bosqichlar

### 1-bosqich. Barqarorlashtirish va zaxira (4 qadam, murakkabligi: past)

| Qadam | Ish | Qator |
| --- | --- | --- |
| 1.1 | Kamera ruxsati xatosi, `npm audit fix`, mijozga koʻrinadigan `.env` matni, `try-on-v1` tegi | ~120 |
| 1.2 | Brauzer testlari (`tests/e2e`): kamera, 3D, zaxira rejim | ~350 |
| 1.3 | Kechikish filtri, kiyim almashtirish poygasi, hajm hisobi | ~250 |
| 1.4 | Haqiqiy kamerada kiyim koʻrinmasligi: qirqilgan kadr, yorugʻlik, kutish oynasi, qayta tiklanish | ~250 |

Fayllar: `next.config.ts`, `package-lock.json`, `src/lib/try-on/{body,skeleton,geometry}.ts`, `garment-3d.ts`, `uz-tryon.ts`; yangi `tests/e2e/{helpers,try-on-camera.spec,try-on-garment.spec}.ts`.

**Qabul mezoni:**
- Bosh sahifa, doʻkon va mahsulot sahifasidan menyu orqali kirilganda kamera 3 tadan 3 tasida ochiladi (hozir 0).
- Kechikish 40 ms dan kam (hozir 112), qoʻl tinch turganda titrash oshmaydi.
- `npm audit --omit=dev` 0 ta xato beradi. 320 ta eski test oʻtadi.

### 2-bosqich. 3D dvigatel poydevori (3 qadam, murakkabligi: yuqori)

| Qadam | Ish | Qator |
| --- | --- | --- |
| 2.1 | `try-on-studio.tsx` ni boʻlish: UI alohida, dvigatel alohida. Koʻrinish oʻzgarmaydi | ~400 |
| 2.2 | Kuzatuvni Web Worker'ga oʻtkazish; video va kiyimni bitta kadrdan chizish | ~400 |
| 2.3 | Perspektivali kamera va tezlik oʻlchagich (faqat ishlab chiqishda) | ~300 |

Yangi fayllar: `try-on/engine/{frame-loop,compositor,tracking-worker}.ts`.

**Qabul mezoni:**
- Kiyim va video bir xil kadrdan chiziladi (farq 0 kadr).
- Asosiy oqimdagi ish 95 % kadrda 16 ms dan kam.
- Loyiha egasining kompyuterida haqiqiy kamerada kamida 30 kadr/s.
- Worker ishlamaydigan brauzerda hozirgi usul zaxira boʻlib qoladi.
- Kuzatuv ishga tushayotganda sahifa qotmaydi (hozir Intel UHD'da birinchi ochilishda 5–12 soniya, keyin 2 soniya qotadi).

### 3-bosqich. Realistik kiyim va PBR (4 qadam, murakkabligi: juda yuqori)

Avval **faqat bitta hudi** toʻliq qilinadi. U yoqsa, qolganlariga oʻtiladi.

| Qadam | Ish | Qator |
| --- | --- | --- |
| 3.1 | Mayda toʻrda burmalarni hisoblab, normal map'ga koʻchirish (ikkinchi UV bilan) | ~400 |
| 3.2 | Choklar, bogʻich, manjet va qaytadan yasalgan kapyushon | ~400 |
| 3.3 | Mahsulot suratidan old tomon teksturasi, haqiqiy qora rang, muhit yorugʻligi | ~350 |
| **Nazorat** | **Loyiha egasi hudini haqiqiy kamerada koʻradi va qaror qiladi** | |
| 3.4 | Futbolka va yana 2 ta ustki kiyim | ~400 |

Fayllar: `tools/garments/*`, `garments/specs/*`, `public/media/garments/*`, `garment-3d.ts`.

**Qabul mezoni** (`noir-oversize-hudi`, audit 1-jadvalidagi usulda):
- Umumiy yorugʻ-soya farqi kamida 8 % (1.2 qadamda bajarildi: 13,9; haqiqiy suratda 13,8).
- Burma va chok farqi kamida 5 % (hozir 3,4; haqiqiy suratda 8,8).
- Oʻrtacha yorqinlik 40 dan past (1.2 qadamda bajarildi: 36).
- Kapyushon 4 xil sinov pozasining hammasida yopiq. GLB 1,5 MB dan kichik.

**Toʻxtash qoidasi:** 3.3 dan keyin mezon bajarilmasa yoki natija yoqmasa, oʻz pipeline'imizni choʻzmaymiz. Ikki yoʻldan biri tanlanadi: tijorat litsenziyali tayyor 3D model sotib olish yoki Blender oʻrnatish.

### 4-bosqich. Tana kuzatuvi va oʻlcham (2 qadam, murakkabligi: yuqori)

| Qadam | Ish | Qator |
| --- | --- | --- |
| 4.1 | Yelka, gavda va boʻyni oʻlchash; S–XL farqi koʻzga koʻrinishi | ~350 |
| 4.2 | Yelka va tirsak egilishini tuzatish, yengil mato tebranishi | ~400 |

Fayllar: `src/lib/try-on/{skeleton,rig,body}.ts`, `src/lib/garments/fit.ts`, `garment-3d.ts`.

**Qabul mezoni:**
- S va XL etak kengligi kamida 8 % farq qiladi.
- Yeng uchi bilakdan kadr balandligining 4 % idan koʻp siljimaydi.
- 4 xil sinov pozasida tana kiyimdan chiqib qolmaydi.

Eslatma: kamera aniq santimetr bermaydi. Sahifada natija "taxminiy oʻlcham" deb yoziladi.

### 5-bosqich. AI provayder (2 qadam, murakkabligi: oʻrta)

| Qadam | Ish | Qator |
| --- | --- | --- |
| 5.1 | FASHN'ni ikki bosqichli soʻrovga oʻtkazish: boshlash, keyin holatni soʻrash | ~350 |
| 5.2 | Kunlik xarajat chegarasi, ishonchli IP, maxfiylik matni, testlar | ~300 |

**API oʻzgarishi:** `tryOnAction(formData)` oʻrniga `startTryOn(formData)` → imzolangan `jobId`, keyin `getTryOn(jobId)`. Imzo boshqa odam natijani ochib koʻrishining oldini oladi. Saytning boshqa API'lari oʻzgarmaydi.

**Qabul mezoni:**
- Haqiqiy kalit bilan 5 ta sinov suratidan 5 tasi natija yoki tushunarli xato qaytaradi.
- Har bir server soʻrovi 10 soniyadan qisqa.
- Kalit yoʻq boʻlsa, hech narsa yuborilmaydi va mijozga oddiy tilda aytiladi.
- Kunlik chegaradan keyingi soʻrov provayderga yetib bormaydi.

### 6-bosqich. Gibrid rejim (2 qadam, murakkabligi: oʻrta)

| Qadam | Ish | Qator |
| --- | --- | --- |
| 6.1 | "Jonli 3D / AI surat" almashtirgichi va yagona holat boshqaruvi | ~400 |
| 6.2 | AI natija oynasi: oldin/keyin solishtirish, yuklab olish, qayta urinish | ~300 |

**Qabul mezoni:**
- 10 marta almashtirilganda mahsulot va rang saqlanadi.
- Almashtirish 300 ms dan tez.
- Sahifadan chiqilganda kamera oʻchadi. AI natijada doim "AI yaratgan surat" yozuvi turadi.

### 7-bosqich. Tezlik, maxfiylik, production (2 qadam, murakkabligi: oʻrta)

| Qadam | Ish | Qator |
| --- | --- | --- |
| 7.1 | CSP, soʻrov hisobini bazada saqlash, GLB siqish | ~350 |
| 7.2 | Qurilmalarda sinov va yakuniy hisobot | ~200 |

7.1 bazaga bitta yangi jadval qoʻshadi. Eski jadvallarga tegilmaydi, migratsiyadan oldin alohida ruxsat soʻraladi.

**Qabul mezoni:**
- Windows (Chrome, Edge), Android Chrome va iPhone Safari'da try-on ochiladi.
- Oʻrta darajali Android'da kamida 24 kadr/s.
- 30 daqiqa ishlaganda xotira 50 MB dan koʻp oshmaydi.
- Loglarda surat yoki surat manzili yoʻq.

## 4. Kerak boʻladigan narsalar

| Nima | Qachon | Kimdan |
| --- | --- | --- |
| Yangi npm paket | hozircha kerak emas | |
| FASHN kaliti ($7.50 = 100 surat) | 5-bosqich | loyiha egasi |
| Haqiqiy kamerada sinov (2–3 skrinshot) | 1, 2, 3 va 4-bosqich oxirida | loyiha egasi |
| Hudi va futbolkaning old va orqa surati, tekis yorugʻlikda | 3.3 qadam | loyiha egasi (boʻlsa yaxshi, shart emas) |

## 5. Xavflar

| Xavf | Ehtimol | Chora |
| --- | --- | --- |
| Oʻz pipeline'imiz surat darajasidagi realizmga yetmaydi | yuqori | 3-bosqichdagi toʻxtash qoidasi |
| Worker iPhone Safari'da ishlamaydi | oʻrta | hozirgi usul zaxira boʻlib qoladi |
| AI xarajati nazoratdan chiqadi | oʻrta | 5.2 dagi kunlik chegara, kalit faqat serverda |
| Katta fayl boʻlinganda biror narsa buziladi | oʻrta | avval 1.2 dagi brauzer testlari yoziladi |
| Mijoz surati uchinchi tomonga ketadi | past | rozilik, EXIF tozalash; FASHN suratni soʻrov tugashi bilan oʻchiradi |

## 6. Litsenziyalar

- Tijoratda mumkin: FASHN API, MediaPipe (Apache-2.0), three.js (MIT), poly2tri (BSD-3), oʻz pipeline'imiz.
- Tijoratda **mumkin emas**: IDM-VTON, FASHN VTON 1.5 ning standart yigʻmasi (NVIDIA parseri tufayli).
- Showroom'dagi sinov krossovka modeli vaqtinchalik (CC BY), ishga tushirishdan oldin almashtiriladi.

## 7. Sinov strategiyasi

1. **Unit testlar:** filtr, skelet, oʻlcham, provayder. Har qadamda.
2. **Brauzer testlari:** soxta kamera va sunʼiy poza bilan, Edge'da. 1.2 dan boshlab har qadamda.
3. **Oʻlchov:** yorugʻ-soya farqi, kechikish, kadr tezligi. Har bosqich oxirida oldingi raqam bilan solishtiriladi.
4. **Haqiqiy kamera:** faqat loyiha egasi qila oladi. Usiz bosqich "tugadi" deb hisoblanmaydi.

## 8. Qarorlar

1. 1-bosqich boshlandi (2026-12-11).
2. AI xizmati hali tanlanmagan: avval OpenRouter'da sinaladi, natija yoqmasa FASHN. 5-bosqichgacha javob kutishi mumkin.
