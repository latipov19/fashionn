# VYBEVERSE: virtual try-on texnik auditi

Sana: 2026-12-11. Tekshirilgan holat: `main`, commit `9b9a4eb`. Audit davomida sayt kodi, bazasi va paketlari oʻzgartirilmadi.

Har bir xulosa uch xil belgi bilan yozilgan:

- **VERIFIED**: ishga tushirib koʻrilgan, oʻlchangan yoki kodda bevosita yozilgan.
- **PARTIALLY VERIFIED**: koddan xulosa qilingan, lekin ishda sinalmagan.
- **UNKNOWN**: hali tekshirilmagan, taxmin qilinmaydi.

## 1. Qisqa xulosa

1. Loyiha sogʻlom: typecheck va lint toza, 320 ta testning hammasi oʻtdi, production build muvaffaqiyatli. **VERIFIED**
2. **Eng jiddiy xato:** saytning boshqa sahifasidan menyu orqali Try-on ga oʻtilsa, kamera har doim rad etiladi. Sahifani yangilasa ishlaydi. Tuzatish bir necha qator. **VERIFIED**
3. Kiyim harakatdan oʻrtacha 112 ms orqada qoladi. Sababi silliqlash filtri notoʻgʻri sozlangan. **VERIFIED**
4. 3D hudi yassi koʻrinadi: koʻkragidagi yorugʻ-soya farqi 2,8 %, oʻsha hudining haqiqiy suratida 13,8 %. **VERIFIED** (bitta mahsulotda)
5. AI boʻlimi buzilmagan, unga kalit qoʻyilmagan. **VERIFIED**

## 2. Haqiqiy stek (VERIFIED)

| Qism | Texnologiya |
| --- | --- |
| Sayt | Next 16.4.5 (App Router), React 19.3.1, TypeScript 6, Tailwind 4 |
| 3D | three 0.187, @react-three/fiber 9.8.2, drei 10.7.9 |
| Kuzatuv | MediaPipe tasks-vision 1.2.2: Pose Lite va Selfie Multiclass, brauzerning oʻzida |
| Baza | Drizzle 0.45; lokalda PGlite, serverda Postgres |
| Server | server action'lar, sharp 0.35.5, zod 4 |
| Test | Vitest 5 (15 fayl, 320 test). Playwright oʻrnatilgan, lekin `tests/e2e` boʻsh |

## 3. Mavjud arxitektura

| Qatlam | Joyi | Vazifasi |
| --- | --- | --- |
| Sahifa va boshqaruv | [try-on-studio.tsx](../src/components/try-on/try-on-studio.tsx) | UI, kadr sikli, holatlar (708 qator) |
| 3D dvigatel | [garment-3d.ts](../src/components/try-on/garment-3d.ts) | GLB yuklash, skelet, yorugʻlik, chizish |
| Kuzatuv | [pose-tracker.ts](../src/components/try-on/pose-tracker.ts), [body-masker.ts](../src/components/try-on/body-masker.ts) | tana nuqtalari; soch, yuz va qoʻl maskasi |
| Hisob-kitob | [src/lib/try-on](../src/lib/try-on) | filtrlar, skelet yechimi, yorugʻlik |
| AI | [src/server/try-on](../src/server/try-on) | provayder interfeysi: FASHN, IDM-VTON yoki oʻchiq |
| Kiyim yasash | [tools/garments](../tools/garments) | andoza → tikish → kiydirish → GLB |

## 4. Hozirgi try-on jarayoni

1. Mijoz sahifani ochadi va tugmani bosadi. Kamera faqat shundan keyin ishga tushadi.
2. MediaPipe har kadrda 33 ta tana nuqtasini, har 2–4 kadrda soch va teri maskasini topadi.
3. Mahsulotning 3D modeli bor boʻlsa, u skelet boʻyicha egiladi. Boʻlmasa, 2D surat choʻziladi.
4. Soch, yuz, boʻyin va qoʻllar kiyim ustidan qayta chiziladi.
5. AI yoqilgan boʻlsa, mijoz rozilik berib bitta surat yuboradi. Hozir bu qadam oʻchiq.

## 5. Ishlayotgan qismlar

| Qism | Holat |
| --- | --- |
| Doʻkon, qidiruv, mahsulot sahifasi, admin panel, roʻyxatdan oʻtish | **VERIFIED** (testlar va build) |
| Kamera faqat tugma bilan yoqiladi, sahifadan chiqqanda oʻchadi | **PARTIALLY VERIFIED** (kod) |
| Kamera tasviri serverga yuborilmaydi | **PARTIALLY VERIFIED** (kod) |
| 3D kiyim 4 xil holatda (qoʻl pastda, koʻtarilgan, oldinga uzatilgan, tana burilgan) faollashadi | **VERIFIED** (sunʼiy poza bilan) |
| Andozadan GLB gacha kiyim yasash pipeline'i | **VERIFIED** |

## 6. Buzilgan va chala qismlar

| № | Muammo | Holat | Dalil |
| --- | --- | --- | --- |
| 1 | Menyu orqali kirilganda kamera ishlamaydi | **VERIFIED** | `/`, `/shop` va mahsulot sahifasidan 3 tadan 3 tasida `NotAllowedError`; toʻgʻridan-toʻgʻri ochilganda ishlaydi |
| 2 | Kiyim harakatdan orqada qoladi | **VERIFIED** | 112 ms; qoʻl oʻrtacha tezlikda siljisa 43 piksel |
| 3 | Hudi yassi, "noir" qora emas, kulrang | **VERIFIED** | 1-jadvalga qarang |
| 4 | Kapyushon boʻyin oldida ochilib qolgan, ichidan fon koʻrinadi | **VERIFIED** | `noir-oversize-hudi` rendori |
| 5 | Kiyim hajmi odamga qarab oʻzgarmaydi | **PARTIALLY VERIFIED** | [garment-3d.ts:275-284](../src/components/try-on/garment-3d.ts#L275-L284): model kattalashadi, keyingi qator uni qaytarib yuboradi |
| 6 | Video va kiyim har xil kadrdan chiziladi | **PARTIALLY VERIFIED** | jonli `<video>` ustiga oldingi kadr natijasi tushadi |
| 7 | Tez almashtirilganda eski kiyim yangisini bosib qoʻyishi mumkin | **PARTIALLY VERIFIED** | [garment-3d.ts:214](../src/components/try-on/garment-3d.ts#L214): `loading` hech narsani toʻxtatmaydi |
| 8 | 9 ta ustki kiyimdan faqat 2 tasida 3D model bor; shimlar umuman qoʻllanmaydi | **VERIFIED** | registr |
| 9 | Savat va buyurtma sahifalari yoʻq, havolalar 404 beradi | **VERIFIED** | [site-header.tsx:66](../src/components/shell/site-header.tsx#L66) |

**1-jadval. Nima uchun yassi: `noir-oversize-hudi`, koʻkrak qismi**

| Oʻlchov | Audit paytida | 1.2 qadamdan keyin | Mahsulot surati |
| --- | --- | --- | --- |
| Umumiy yorugʻ-soya farqi | 2,8 % | 13,9 % | 13,8 % |
| Burma va chok farqi | 1,3 % | 3,4 % | 8,8 % |
| Oʻrtacha yorqinlik (0 qora, 255 oq) | 63 | 36 | 24 |

**Tuzatish (2026-12-11).** Audit bu jadvalning asosiy sababini topa olmagan edi. Asl sabab `9b9a4eb` dagi xato: GLB fayllarga soya maʼlumoti (`COLOR_0`) boʻsh yozilgan, brauzer uni 0 deb oʻqib, mato rangini butunlay oʻchirgan. Shu sababli hamma rang bir xil tekis kulrang chiqqan. 1.2 qadamdagi rang testi buni topdi, xato tuzatildi. Quyidagi birinchi ikki sabab burmalarga hali ham taʼsir qiladi.

Sabablari:

- Modelda choklar, ip, bogʻich va mayda burmalar yoʻq. Toʻr katagi 2 sm, undan mayda burma sigʻmaydi.
- Mato fakturasi 1,5 metrdan bitta ustun uchun 1 piksel chiqadi, koʻrinishi uchun kamida 2 kerak.
- Qora rang ataylab ochartirilgan: burmalar koʻrinsin deb qilingan, natijada kulrang boʻlib qolgan. Bu ham shu xato ustida sozlangan edi, 1.2 qadamda qayta sozlandi.

## 7. Nega AI boʻlimi "ulanmagan" deydi (VERIFIED)

Sayt AI provayderni `.env.local` dagi sozlamadan tanlaydi. U yerda `TRYON_PROVIDER` ham, `FASHN_API_KEY` ham yoʻq, shuning uchun [provider.ts](../src/server/try-on/provider.ts) boʻsh javob qaytaradi va sahifa "ulanmagan" deb yozadi. Bu toʻgʻri xulq: soxta natija koʻrsatilmaydi.

Rozilik, soʻrov chegarasi, suratni qayta kodlash va FASHN mijozi yozilgan. **Haqiqiy kalit bilan hech sinalmagan (UNKNOWN).**

Qoʻshimcha xato: oʻsha yozuv mijozga ".env.local ga kalit qoʻying" deb ichki sozlamani koʻrsatadi. Bu gap faqat adminga koʻrinishi kerak.

## 8. Texnik qarz

- `try-on-studio.tsx` 708 qator: UI, kadr sikli va holatlar bitta faylda. **VERIFIED**
- Brauzer testlari repoda yoʻq, vaqtinchalik `.tmp` papkasida turibdi. **VERIFIED**
- [GARMENTS.md](GARMENTS.md) dagi "kiyim 0,82–1,22 oraligʻida kattalashadi" degan gap notoʻgʻri (6-boʻlim, 5-band). **PARTIALLY VERIFIED**
- 3D kamera ortografik: perspektiva yoʻq, yaqinlashganda kiyim "stiker"ga oʻxshaydi. **VERIFIED** (kod)

## 9. Unumdorlikdagi tor joylar

- Poza va maska brauzerning asosiy oqimida ishlaydi va chizishni toʻxtatib turadi. **PARTIALLY VERIFIED** (kod)
- Sizning kompyuteringizda 21 kadr/s oʻlchangan, lekin bu oxirgi yangilanishdan oldin. Hozirgi tezlik haqiqiy kamerada **UNKNOWN**.
- RTX 4050 boʻsh turgan edi. Brauzer qaysi video kartada ishlashi **UNKNOWN**; Windows → Grafika sozlamalaridan brauzerni "yuqori unumdorlik"ka oʻtkazib koʻrish mumkin.
- Kiyim GLB fayllari 857 va 949 KB, siqilmagan. **VERIFIED**

## 10. Xavfsizlik

| Masala | Daraja | Holat |
| --- | --- | --- |
| `npm audit`: productionda 1 critical (`cross-spawn`), 1 high (`ws`). Ikkalasi bilvosita; `npm audit fix` yangi major versiyasiz tuzatadi | oʻrta | **VERIFIED** |
| Content-Security-Policy yoʻq | oʻrta | **VERIFIED** |
| Soʻrov chegarasi IP ni `x-forwarded-for` dan oladi, uni soxtalashtirish mumkin. Pullik AI yoqilsa, bu pul yoʻqotish xavfi | yuqori (AI yoqilganda) | **PARTIALLY VERIFIED** |
| Soʻrov hisobi xotirada: server qayta yonsa nolga tushadi | oʻrta | **VERIFIED** (kod) |
| AI soʻrovi serverni 150 soniyagacha band qilishi mumkin | oʻrta | **PARTIALLY VERIFIED** |
| Kalitlar brauzerga chiqmaydi, surat diskka yozilmaydi | yaxshi | **PARTIALLY VERIFIED** |

## 11. Mavjud assetlar

| Asset | Soni | Vazifasi |
| --- | --- | --- |
| `public/media/garments/*.glb` | 2 | try-on kiyimlari: suyakli (17 boʻgʻin), normal map bilan |
| `public/media/ai/3d/*.glb` | 6 | showroom uchun. Suyagi yoʻq, try-on ga yaramaydi |
| Fonsiz mahsulot suratlari | 5 | 2D try-on va kelajakdagi tekstura uchun manba |
| `garments/specs`, `garments/out` | 2 toʻplam | andoza, tikish chizmasi, tekshiruv hisoboti |

## 12. AI provayderlar (2026-12-11 holati)

| Variant | Litsenziya va narx | Xulosa |
| --- | --- | --- |
| **FASHN API v1.6** | tijoratga ruxsat; $0.075 / surat, eng kam xarid $7.50 (100 surat); maqomi "Stable" | **Tavsiya.** Kodi bizda tayyor |
| FASHN Try-On Max | 1–5 kredit / surat; maqomi "Preview" | Keyinroq, sifat yetmasa |
| Google virtual-try-on-001 | $0.06 / surat | **Olinmaydi:** 2027-01-20 da oʻchiriladi |
| FASHN VTON 1.5 (oʻz serverimizda) | asosiy model Apache-2.0, lekin yordamchi parser NVIDIA SegFormer litsenziyasida (faqat notijorat) | **Olinmaydi:** 8 GB video xotira kerak, bizda 6 GB |
| IDM-VTON | CC BY-NC-SA | Faqat shaxsiy sinov, sotuvda mumkin emas |

## 13. Tavsiya etilgan arxitektura

Saytni qaytadan yozish shart emas. Mavjud qatlamlar saqlanadi, uch dvigatel aniq ajratiladi:

```
                 ┌── C: Kuzatuv (Web Worker: poza + maska + oʻlcham)
 kamera kadri ───┤                     │
                 │                     ▼
                 ├── A: Jonli 3D (GLB, har kadrda, qurilmada)
                 │
                 └── B: AI surat (1 ta surat, rozilik bilan, serverda)
                                       │
        Rejim almashtirgich: tanlangan mahsulot va rang saqlanadi
```

Batafsil reja: [VYBEVERSE_UPGRADE_ROADMAP.md](VYBEVERSE_UPGRADE_ROADMAP.md).

## 14. Hali nomaʼlum (UNKNOWN)

- Haqiqiy kamerada `9b9a4eb` dan keyingi koʻrinish va tezlik.
- iPhone Safari va Android Chrome'da ishlashi.
- FASHN ning bizning suratlarimizdagi sifati (kalit kerak).

## Manbalar

[FASHN narxlari](https://help.fashn.ai/plans-and-pricing/api-pricing) · [FASHN v1.6](https://docs.fashn.ai/api-reference/tryon-v1-6) · [FASHN VTON 1.5](https://github.com/fashn-AI/fashn-vton-1.5) · [FASHN parser](https://huggingface.co/fashn-ai/fashn-human-parser) · [NVIDIA SegFormer litsenziyasi](https://github.com/NVlabs/SegFormer/blob/master/LICENSE) · [Google virtual-try-on-001](https://docs.cloud.google.com/vertex-ai/generative-ai/docs/models/imagen/virtual-try-on-001) · [Google narxlari](https://cloud.google.com/vertex-ai/generative-ai/pricing)
