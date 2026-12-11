# 3D kiyim pipeline va virtual kiyib koʻrish

Kim uchun: VYBEVERSE egasi va loyihada ishlaydigan dasturchi. Bu hujjat nima bor, qanday ishlaydi va yangi kiyim qanday qoʻshilishini tushuntiradi. Texnik tafsilotlar ingliz tilida kod izohlarida.

---

## 1. Avvalgi holat (audit, 2026-11-25)

- **Try-on** (`/try-on`) packshot PNG rasmni MediaPipe Pose nuqtalari boʻyicha uchburchak toʻr bilan tanaga egardi (2D warp). Kiyimning hajmi, orqa tomoni, matosi va oʻlchami yoʻq edi: burilganda yassi rasm boʻlib qolardi.
- **3D modellar** (`public/media/ai/3d`): 6 ta GLB, Hunyuan3D AI'da rasmdan yasalgan. Ular faqat koʻrsatish uchun: tikilmagan, rig qilinmagan, oʻlchamga asoslanmagan.
- **Oʻlchamlar**: faqat barcha ustki kiyimlar uchun umumiy demo oʻlcham jadvali (koʻkrak, uzunlik, yelka).
- **Dasturlar**: Blender, CLO3D, Marvelous Designer oʻrnatilmagan. Python 3.14 bor, PATH'da emas. GPU: RTX 4050 Laptop + Intel UHD (gibrid noutbuk).

Qaror (egasi bilan kelishilgan): hech qanday dastur oʻrnatmasdan, loyiha ichida TypeScript pipeline. Pilot: Cut Line Futbolka va Noir Oversize Hudi.

## 2. Arxitektura

```
garments/specs/<id>.json        oʻlcham spec'i (qoʻlda yoziladi, yagona kirish)
        │  npm run garments:build -- <id>
        ▼
tools/garments/
  drafts/        lekalo: tana, yeng (kallak oʻmizga moslab yechiladi), rezinka, kapyushon, choʻntak
  mesh.ts        boʻlaklarni uchburchaklash (constrained Delaunay, poly2tri), chok juftlari
  mannequin.ts   oʻlchamli maneken: loft, qoʻl/oyoq naychalari, bosh, skelet (A-pose 30°)
  sdf.ts         tana masofa maydoni (torso 1 sm grid + analitik qismlar)
  placement.ts   boʻlaklarni tana atrofiga joylash
  solver.ts      XPBD: tikish → payvandlash → (kapyushonni buklash) → gravitatsiya bilan drape
  skin.ts        skin weights (boʻlak mintaqasi boʻyicha suyaklar + silliqlash)
  textures.ts    mato normal map'lari (jersey, flis, rib, twill)
  export.ts      GLB: kiyim + maneken okklyuderi + skelet
  validate.ts    validatsiya hisoboti
  svg.ts         chop etiladigan lekalo varagʻi (1:1)
        ▼
public/media/garments/<id>.glb            try-on yuklaydigan model
garments/out/<id>/pattern-M.svg|json      lekalo
garments/out/<id>/report-M.md|json        validatsiya hisoboti
src/content/garments.generated.json       reyestr (sayt shuni oʻqiydi)
        ▼
src/components/try-on/garment-3d.ts       three.js: GLB, poza, kamera, yorugʻlik, soya
src/lib/try-on/skeleton.ts                MediaPipe world landmark → suyak pozasi
src/lib/try-on/light.ts                   kameradan yorugʻlikni baholash
```

## 3. Pipeline bosqichlari

1. **Spec tekshiruvi.** Majburiy oʻlchamlar bormi, har birining manbasi (`measured`, `size-chart`, `estimated`), deklaratsiya qilingan fit koʻkrakdagi erkinlikka mosmi.
2. **Lekalo.** Har bir kiyim turi oʻz boʻlaklaridan chiziladi. Choklar qirra yoʻllarini juftlaydi; yeng kallagining balandligi oʻmiz uzunligiga teng boʻlguncha yechiladi; rezinka `ribRatio` bilan qisqaroq chiziladi; kapyushonning boʻyin qirrasi yoqaning yarmiga teng; kesikchalar, don yoʻnalishi, chok haqi.
3. **Mesh.** Har bir boʻlak ~2 sm uchburchaklarga boʻlinadi (tor boʻlaklar kamida 3 qator). Chokning ikki tomoni bir xil parametrlarda namunalanadi, shuning uchun har bir nuqtaning juftli nuqtasi bor.
4. **Joylashtirish.** Old/orqa tana kesimi boʻylab, yenglar qoʻl oʻqi atrofida, rezinkalar boʻyin/bilak/son atrofida, kapyushon boshga kiyilgan holatda, choʻntak old boʻlak ustida.
5. **Tikish.** Gravitatsiyasiz, chok qattiqligi asta oshiriladi.
6. **Payvandlash.** Chok juftlari bitta vertexga birlashadi; mesh bir xil yoʻnalishga keltiriladi.
7. **Kapyushonni buklash** (faqat kapyushonli kiyim): bosh kollideri olib qoʻyilib, kapyushon orqaga va pastga itariladi.
8. **Drape.** Gravitatsiya, ishqalanish, oʻz-oʻzi bilan toʻqnashuv; mato tinchlanguncha.
9. **Skinning, normallar, eksport, qayta oʻqib tekshirish.**
10. **Reyestr.** Faqat bazaviy oʻlcham (`baseSize`) reyestrga yoziladi.

Vaqt: futbolka ~50 s, hudi ~60 s (CPU).

## 4. Oʻlchamlar

Sxema: `src/lib/garments/spec.ts`. Har bir oʻlchamning nomi, oʻlchash yoʻriqnomasi (`howTo`) va manbasi bor. Majburiy roʻyxatlar: futbolka 13 ta, hudi 22 ta, bomber 21 ta (bomberning lekalosi hali yozilmagan, build aniq xato beradi).

- Odam uchun santimetr, 3D'da metr.
- `grading.perStep`: har bir oʻlcham qadamida oʻzgarish (masalan, koʻkrak +6 sm). Kiyim butunlay masshtablanmaydi.
- **Prototip qoidasi:** biror majburiy oʻlcham `estimated` boʻlsa, kiyim hech qachon "production" deb chiqmaydi. `status: "production"` deb yozilsa-yu, taxminiy oʻlcham boʻlsa, validator xato beradi.

Hozirgi ikki kiyimda koʻkrak, uzunlik, yelka **demo oʻlcham jadvalidan** (tasdiqlanmagan), qolganlari **taxminiy**, izohlari bilan.

## 5. Mato

`src/lib/garments/fabrics.ts`: jersey, qalin jersey, frantsuz terri, flis, denim, poliester, neylon, bomber twill, rib. Har birida GSM, qalinlik, XPBD qattiqligi (stretch/bend compliance), ruxsat etilgan choʻzilish, damping, ishqalanish, PBR roughness va sheen bor. **Hammasi taxminiy** (`source: "approximate"`): laboratoriyada oʻlchanmagan, bu loyihaning solveri uchun sozlangan.

## 6. Tana va oʻlcham tizimi

`src/lib/garments/body.ts`: S, M, L, XL etalon erkak tanalari (boʻy, yelka, koʻkrak, bel, son, boʻyin, qoʻl uzunligi, qoʻl aylanasi, bilak, tana uzunligi), **taxminiy**. Maneken shu oʻlchamlardan quriladi: kesimlar perimetri aynan profildagi aylanaga teng. Fit diapazonlari (`fit.ts`): har bir kiyim turi uchun tor/oddiy/erkin/oversize koʻkrak erkinligi.

## 7. Rig

Bitta skelet, 17 suyak: `hips, spine, chest, neck, head, shoulder_L/R, upper_arm_L/R, forearm_L/R, hand_L/R, thigh_L/R, shin_L/R`. Dam olish pozasi: A-pose 30° (45° da chuqur oʻmizli yeng qoʻldan sudrab tushardi). Suyaklarning dam olish aylanishi identity, faqat siljish. Skin: har bir boʻlak oʻz mintaqasining suyaklariga bogʻlanadi (yeng hech qachon umurtqaga emas), keyin mesh boʻylab silliqlanadi, 4 tagacha taʼsir. Rig'ni oʻzgartirsangiz, `RIG.version` ni oshiring.

## 8. Validatsiya

Har bir build `garments/out/<id>/report-M.md` yozadi. Tekshiruvlar:

- **spec**: majburiy oʻlchamlar, manbalar, fit va erkinlik;
- **pattern**: kontur yoʻnalishi, oʻzini kesib oʻtish, har bir qirra chokda yoki ochiq deb belgilangan, choklar uzunligi farqi, rezinka nisbati, kesikchalar, lekalodan chiqqan oʻlchamlar spec'ga mosligi;
- **mesh**: non-manifold qirralar, teskari normallar, nol yuzali uchburchaklar, tanaga kirish, matoning ruxsat etilganidan ortiq choʻzilishi (qaysi boʻlakda), payvanddan oldingi chok oraligʻi;
- **skin**: vaznlar yigʻindisi, mavjud suyaklar;
- **export**: GLB qayta oʻqiladi: skelet rig'ga mos, kiyim mesh'i bor, balandlik va yoʻnalish toʻgʻri, hajm.

Xato boʻlsa kiyim production'ga chiqmaydi; production deb yozilgan kiyim xato bilan eksport qilinmaydi.

## 9. Eksport standarti

- GLB, metr, +Y yuqoriga, +Z old tomon, +X kiyuvchining chap tomoni, koordinata boshi polda.
- Bitta `vybeverse_rig` skin, yuqoridagi 17 suyak shu tartibda.
- `garment` tugun: har bir mato uchun alohida primitive, PBR material (normal map, roughness, sheen), `doubleSided`.
- Kiyim vertexlarida `COLOR_0`: oldindan hisoblangan ambient occlusion (`tools/garments/occlusion.ts`). Har bir vertexdan 16 ta nur kiyim va tanaga urilishi, hamda drape burmalarining chuqurligi. Burmalar, qoʻltiq osti, kapyushon ichi va choʻntak har qanday yorugʻlikda koʻrinadi; try-on'da qoʻshimcha xarajat yoʻq.
- `body_occluder` tugun (`extras.role = "occluder"`): drape qilingan maneken, **boshsiz**, 1,5 sm ichkariga qisilgan, oʻsha skeletga skin qilingan. Try-on uni koʻrsatmaydi: faqat chuqurlik va soya uchun. Boshi yoʻq, chunki foydalanuvchining boshi kamera tasviridan (segmentatsiya) kesib qoʻyiladi; maneken boshi kapyushonni tuxum shaklida kesib qoʻyardi.
- `garment_root.extras`: kiyim id, tur, oʻlcham, status, ranglar, mato, rig versiyasi.
- Rang: GLB'da birinchi rang; try-on mahsulot rangini materialga beradi, model qayta yuklanmaydi.

## 10. Reyestr

`src/content/garments.generated.json` ni faqat build yozadi. Har bir yozuvda: mahsulot, tur, status, fit, mato, model URL va hajmi, lekalo yoʻli, ranglar, oʻlchamlar (manbasi bilan), rig, validatsiya natijasi. `garmentForProduct(handle)` (`src/lib/garments/registry.ts`) try-on katalogiga 3D modelni biriktiradi.

## 11. Virtual kiyib koʻrish (try-on)

- Mahsulotning 3D modeli boʻlsa, try-on 3D'da ishlaydi. Boʻlmasa, avvalgi 2D koʻrinish (fonsiz packshot), u ham boʻlmasa, aniq xabar chiqadi.
- **Kuzatuv:** MediaPipe Pose Landmarker (lite) image va **world** landmark'larni beradi. World landmark'lardan tos va koʻkrak orientatsiyasi, qoʻl yoʻnalishlari, yelka kengligi va burilish hisoblanadi (`skeleton.ts`). Koʻrinmagan qoʻl tabiiy osilib turadi. Har bir koordinata One Euro filtri bilan silliqlanadi.
- **Moslash:** kiyim har doim foydalanuvchining tasvirdagi yelka kengligiga tushiriladi, qoʻl segmentlari uning proporsiyasiga moslashadi (0,85–1,18). Gavda balandligi, boʻy va S–XL farqi hali hisobga olinmaydi. Ortografik kamera rig yelka boʻgʻinlari tasvirdagi yelkalarga tushadigan qilib quriladi; yon tomondan turganda masshtab tana balandligidan olinadi. Kameraga yaqinlashsangiz, kiyim kattalashadi.
- **Okklyuziya:** (1) maneken okklyuderi chuqurlikka yoziladi: kiyimning ichki va orqa tomoni koʻrinmaydi; (2) segmentatsiya (Selfie Multiclass) orqali yuz va soch doim, boʻyin yoqadan yuqorida, qoʻllar manjetdan keyin, futbolkada esa yalangʻoch bilaklar kiyim ustidan chiziladi.
- **Yorugʻlik:** har 12 kadrda kamera tasviri 32×18 ga kichraytirilib, yorqinlik, yorugʻlik rangi, qaysi tomondan kelishi hamda tasvirning qora va oq nuqtalari baholanadi. Yorugʻlik rangi va yoʻnalishi shunga moslanadi; kiyim canvas'iga CSS `contrast/brightness` beriladi, shunda kiyimning qorasi va oqi kamera tasvirinikiga mos keladi (web kamera qoralarni koʻtaradi). Xona yorqinligi faqat shu yerda hisobga olinadi: ekspozitsiyani ham unga bogʻlash kiyimni ikki marta qoraytirardi. Asosiy, toʻldiruvchi va orqa (rim) yorugʻlik bor. Kiyim soyasi okklyuder orqali foydalanuvchi tanasiga tushadi. Qirralar 0,5 px yumshatiladi.
- **Mato rangi:** katalogdagi qora (`#17171A`) 1 % dan kam yorugʻlik qaytaradi va burmasiz qora dogʻ boʻlib chiqardi. Shuning uchun qoraroq ranglar 1,2 % ga koʻtariladi (tus saqlanadi). Qorani kulrang qilmasligi uchun yaltirash 40 % ga tushirilgan, mato tuki (sheen) esa tanlangan rangga ergashadi.
- **Bosh:** segmentatsiya maskasi tayyor boʻlguncha (birinchi soniyalar) bosh yuz nuqtalaridan ellips qilib kesiladi, kapyushon yuzni yopmaydi.
- **Holatlar:** kamera ishga tushmoqda, kuzatuv yuklanmoqda, tana aniqlanmoqda, kiyim yuklanmoqda, 3D kiyish faol, kuzatuv yoʻqoldi (400 ms dan keyin kiyim soʻnadi), kamera mavjud emas; joylashish boʻyicha koʻrsatma; ishonch foizi va kadr tezligi.
- **Unumdorlik:** kadr 45 ms dan qimmat boʻlsa, soyalar oʻchadi va 3D 70 % oʻlchamda chiziladi; mask har 2–4 kadrda yangilanadi. three.js va GLB faqat 3D modeli bor mahsulot tanlanganda yuklanadi.
- **Maxfiylik:** oʻzgarmagan: kamera faqat tugma bilan yoqiladi, tasvir qurilmadan chiqmaydi, chiqishda barcha trek'lar toʻxtatiladi.

## 12. RTX 4050 va unumdorlik

- Mato simulyatsiyasi CPU'da (Node). Blender cloth ham CPU'da ishlaydi; CUDA kerak emas.
- Brauzerdagi render (three.js WebGL) va MediaPipe (WebGL delegate) GPU'da ishlaydi. **Gibrid noutbukda brauzer odatda Intel UHD'da ishlaydi.** RTX'dan foydalanish uchun: Windows Sozlamalar → Tizim → Displey → Grafika → brauzerni tanlang → "Yuqori unumdorlik". Renderer `powerPreference: "high-performance"` soʻraydi, lekin Windows sozlamasi ustun.
- Oʻlchangan: headless Edge (SwiftShader, GPU'siz), sintetik poza bilan: 56–73 kadr/s faqat render uchun. Bu MediaPipe'siz raqam; haqiqiy kamera + MediaPipe + segmentatsiya bilan kadr tezligini haqiqiy qurilmada oʻlchash kerak (try-on chipida koʻrinadi).

## 13. Testlar

- `tests/unit/garments.test.ts`: spec sxemasi, grading, lekalo choklari va hosila oʻlchamlar, kallak va oʻmiz, rezinka nisbati, kapyushon yoqasi, mesh juftlari, maneken aylanalari, kichik tikish simulyatsiyasi (ikki kvadrat → sfera), mesh orientatsiyasi, skinning, validator, qurilgan GLB tarkibi.
- `tests/unit/try-on-3d.test.ts`: kvaternionlar, MediaPipe → rig oʻqlari, kameraga qarab turish, burilish, qoʻl yoʻnalishlari, koʻrinmagan qoʻl, silliqlash, yorugʻlik baholash.
- Brauzer QA (`?qa=synthetic`, faqat development): MediaPipe oʻrniga maʼlum pozalar beradi, qolgan hamma narsa haqiqiy kod. 28/28: hudi va futbolka turli pozalarda, rang almashtirish, 2D fallback, kuzatuv yoʻqolishi, kamera trek'lari toʻxtashi, telefon, konsol xatosiz.
- **Haqiqiy kamera bilan test hali qilinmagan** (6-boʻlimga qarang).

## 14. Yangi kiyim qoʻshish

1. `garments/specs/` ga mavjud spec'dan nusxa oling, masalan `static-hudi.json`. `id`, `productHandle` (katalogdagi handle), `name`, `type`, `fit`, `fabric.preset`, `colors` ni oʻzgartiring.
2. Haqiqiy namunani yotqizib, har bir oʻlchamni `MEASUREMENTS[...].howTo` boʻyicha oʻlchang va `"source": "measured"` deb yozing. Oʻlchay olmaganingizni `"estimated"` va `note` bilan qoldiring.
3. `npm run garments:build -- static-hudi`
4. `garments/out/static-hudi/report-M.md` ni oʻqing: xatolarni tuzating, ogohlantirishlarni koʻrib chiqing. `pattern-M.svg` ni ochib lekaloni tekshiring.
5. Hammasi `measured` boʻlsa va xato boʻlmasa, `"status": "production"` qilib yana build qiling.
6. Saytni yangilang: try-on katalogida mahsulot "3D" belgisi bilan birinchi chiqadi.

Boshqa oʻlcham uchun: `npm run garments:build -- static-hudi --size L` (GLB `-L` qoʻshimchasi bilan, reyestrga yozilmaydi).

Yangi kiyim turi (masalan bomber): `tools/garments/drafts/` ga drafter yozish kerak: boʻlaklar, choklar, astar, zamok. Sxemada oʻlchamlari tayyor.

## 15. Cheklovlar (ochiq)

1. **Haqiqiy kamera testi qilinmagan.** Men kameraga kira olmayman. Sinash roʻyxati: yuzma-yuz turish, qoʻllarni koʻtarish, tirsakni bukish, 30–60° burilish, kameraga yaqinlashish/uzoqlashish, har xil yorugʻlik, telefon, kamerani oʻchirish.
2. **Kiyim jonli simulyatsiya qilinmaydi.** Burmalar drape paytida hisoblangan; harakatda kiyim skelet bilan deformatsiyalanadi (skinning). Qoʻl koʻtarilganda yeng choʻziladi, burma qayta hisoblanmaydi.
3. **Oʻlchamlar taxminiy.** Ikkala kiyim prototip; validator "oversize" deb yozilgan hudining koʻkrak erkinligi 12 sm ekanini (amalda "regular") ochiq aytadi.
4. **Maneken anatomik emas**, foydalanuvchi tanasi skanerlanmaydi: kiyim yelka kengligiga qarab masshtablanadi, haqiqiy fit oʻlchanmaydi.
5. **Kapyushon**: tushirilgan holati simulyatsiya qilingan; astari faqat lekaloda. Hudida kapyushonda ~150 qirra ruxsatdan ortiq choʻzilgan (ogohlantirish).
6. **Okklyuziya**: maneken okklyuderi foydalanuvchi tanasining taxmini; kiyimdan oldinda turgan qoʻl uchun segmentatsiya (teri) kerak: uzun yengli koʻylakdagi qoʻl kiyim ostida qolishi mumkin.
7. **Soya va yorugʻlik** taxminiy: kameradan bitta oʻrtacha qiymat olinadi, yorugʻlik xaritasi emas.
8. **Bomber, kurtka, palto, koʻylak** 3D'da yoʻq: ular uchun drafter yozilishi kerak; hozir ular 2D koʻrinishda.

## 16. Keyingi qadamlar

1. Ikki pilot kiyimni haqiqiy kamera bilan sinash va natijaga qarab moslash (masshtab, kapyushon, soya kuchi).
2. Haqiqiy namunalarni oʻlchab, spec'larni `measured` qilish.
3. Bomber drafteri (astar, zamok, yoqa).
4. Ixtiyoriy: Blender (bepul) oʻrnatib, eksport qilingan GLB'larni koʻrish va Cycles (RTX, OptiX) bilan render.
