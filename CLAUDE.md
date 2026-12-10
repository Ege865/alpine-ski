# Alpenglühen — Claude için proje bağlamı

Bu dosya, projeye başka bir Claude oturumunda (ör. Mac'teki Claude masaüstü uygulaması) kaldığı yerden devam
edilebilsin diye yazıldı. Önce bunu, sonra `README.md`'yi oku.

## Kullanıcı ve çalışma biçimi

- Kullanıcıya **her zaman Türkçe** yanıt ver (oyun içi metinler de Türkçe).
- Kullanıcı genelde kısa, tek cümlelik istekler yazar ve görsel referans (ekran görüntüsü / fotoğraf) gönderir.
  Belirsizse neyi anladığını kısaca söyle, gerekirse seçenek sunarak sor.
- Önceki oturum bulutta (claude.ai/code, Linux kapsayıcı) yapıldı; testler yazılımsal WebGL (SwiftShader) ile
  koşturuldu. **Gerçek GPU'da hiç ölçüm yapılmadı** — Mac'te ilk iş `npm run dev` ile oyunu açıp FPS'e ve
  görünüme bakmak faydalı olur.
- GitHub'a henüz hiç push edilmedi (bulut oturumunda depo yoktu). Kullanıcı isterse boş bir GitHub deposu
  oluşturup `git remote add origin …` ile gönderilebilir.

## Komutlar

```bash
npm install
npm run dev          # http://localhost:5173  (dev'de window.__game / __player / __npcs tutamaçları açılır)
npm run build        # tsc -b + vite build
npm test             # scripts/test-race.ts + scripts/test-ghost.ts (başsız, Node/tsx)
npx tsc -b           # hızlı tip kontrolü
npx tsx scripts/dev/ragtest.ts    # ragdoll'u 3 durumda simüle eder (oturma süresi, kayma, NaN kontrolü)
npx tsx scripts/dev/jumpsim.ts    # kicker/drop atlayışlarını başsız simüle eder
npx tsx scripts/dev/horizon2.ts   # istasyonlardan ufuk açıları: uzak panoramanın kaç yönden göründüğü
python3 tools/build_mountain_backdrop.py   # uzak dağ fotoğraflarından WebP atlası üretir (PIL + numpy)
```

Tarayıcı betikleri (`scripts/browser/*.cjs`, Playwright gerekir: `npm i -D playwright && npx playwright install chromium`;
dev sunucusu 5173'te açık olmalı). Betikler SwiftShader bayraklarıyla Chromium açar; gerçek GPU'lu Mac'te
`args` listesini boşaltmak yeterli. Görüntüleri çalışma klasöründeki `shots/` altına yazar (gitignore'da):
- `vista.cjs '[{"name":"x","x":-560,"z":-800,"up":20,"yaw":-20,"pitch":0,"hour":17.6}]'` — sabit kamerayla
  manzara görüntüsü (dev'e özel `window.__camOverride`, `CameraRig.tsx`).
- `fall.cjs '["ad","({x:-175,z:300,heading:0})","Çarpışma",14,[0.25,0.8,1.6,3,50.6,99]]'` — ragdoll düşme serisi.
- `ghost.cjs` — sentetik hayalet koşusu ile hayalet yarışçı görünümü.
- `tour.cjs` — oyuncuyu noktalara ışınlayıp HUD'lu görüntü alır.
SwiftShader çok yavaştır (~1 fps): bekleme döngüleri süreye değil yineleme sayısına göre yazılmalı.
Dev tutamaçları için `window.__game` (race, ghost, store, telemetry…) ve `window.__player.world` kullan; sayfada
`import('/src/…')` ile modül yüklemek ayrı bir modül kopyası verebilir.

## Mimari özeti (ayrıntı README'de)

- Yığın: React 19, TypeScript 5.9, three 0.187, @react-three/fiber 9, drei, zustand, Vite 8.
- Yön kuralı: heading h için ileri = (sin h, 0, cos h), sol = (cos h, 0, −sin h). Kök uzay: +X sol, +Y yukarı, +Z ileri.
  Vadi/güney +Z, zirve kuzeyde (−Z). Oyun alanı |x|,|z| < 1960 m.
- `src/world/` — worker'da dünya üretimi (`worldgen.ts`, `heightfield.ts`), `World.ts` (yükseklik + özellik
  tümsekleri), LOD arazi, `FarTerrain.tsx` (26 km halka, FAR_N=513), `terrainMaterial.ts` (kar/kaya shader'ı:
  triplanar `cliff_side` kaya, `uCrag` döşenebilir eğim dokusuyla kaya sırtı/oluk detayı, çıkıntıda kar, `uFar`),
  `features.ts` + `Features.tsx` (kicker/roller/drop).
- `src/environment/DistantMountains.tsx` — fotoğraf panoraması: 30 km silindir bant, xyww ile uzak düzlemde,
  yalnız gökyüzü piksellerine; 8 segment, örtüşmeli geçiş; atmosfere göre yeniden aydınlatma + pus.
  Kaynak fotoğraflar `assets/environment/mountains/`, çıktı `public/assets/environment/mountains/distant-mountains.webp`.
- `src/physics/skiPhysics.ts` (120 Hz kayak fiziği), `src/physics/ragdoll.ts` (25 parçacıklı PBD ragdoll).
- `src/player/` — `Player.tsx` (fizik döngüsü, ragdoll durum makinesi none/falling/getup, hayalet kaydı),
  `SkierModel.ts` (skinned kayakçı, `override` ile ragdoll karışımı).
- `src/race/` — `courses.ts`, `raceRuntime.ts`, `ghost.ts` (15 Hz kayıt, localStorage `alpenglow.ghost.v1`),
  `GhostSkier.tsx`.
- `src/npc/NpcSkiers.tsx` — 16 NPC (snowpark pisti hariç, `PARK_PISTE` = 1 Çam Yolu).

## Kronoloji (kullanıcının istekleri)

1. Gerçekçi açık dünya Alp kayak simülatörü (proje kurulumu) → commit `3e6a5f3`.
2. "Kayak yapan karakteri gerçekçi yap" → skinned kayakçı, Poly Haven CC0 dokular ve kayalar.
3. Yarış modu (4 parkur), NPC kayakçılar, draw-call birleştirme → `2fc6e6d`.
4. "Hayalet özelliği olsun, gerçekçi düşme olsun, rampalar ve droplar ekle" → yapıldı.
5. İki dağ fotoğrafını uzak arka plan dağları olarak kullan (8 maddelik liste: klasör, panorama, perspektif,
   araziden ayrı, kenar boşluğu yok, sis entegrasyonu, doğal kamera, performans) → yapıldı.
6. "Sıradağları da attığım gibi realistik yapabilir miyiz" (referans: `docs/reference/siradag-referansi-28728.png`)
   → uzak 3D dağlar iyileştirildi (kaya dokusu, kar çıkıntıları, sivri tepeler yumuşatıldı, uzak halka alçaltıldı).
   4–6 numaralı işler `c7d3794` commit'inde.
7. Kullanıcı "Ne istediğimi anladın mı?" diye sordu. **Sonuç referansın seviyesine ulaşmadı**; kullanıcıya şu
   seçenekler soruldu, **yanıt henüz gelmedi**:
   1. 3D dağların kendisi referanstaki gibi olsun: keskin dikey kaya kuleleri, eteklerde kayaların arasına
      sızan yoğun çam ormanı, güçlü ışık/gölge kontrastı (güneşli yüz parlak, gölge mavimsi koyu).
   2. Yeni görsel de uzak arka plan panoramasına eklensin.
   3. Pistlerin yanındaki yakın kaya duvarları alttaki görsel gibi olsun: kırıklı, çıkıntılı, derinlikli kaya,
      çıkıntılarda kar.
   4. Hepsi.
   Devam ederken önce bu soruyu kullanıcıya hatırlat.

8. "Telesiyej istasyonlarını gerçekçi yap, boşluğa düşme hatalarını düzelt, uzak görselleri artır, pist/ağaç
   görünümü referanstaki gibi olsun" →
   - pist kenarı dolguları sınırlandı (en çok 5 m dolgu / 12 m yarma) ve kenar şevleri eklendi; uçurumdan düşme kalmadı.
   - Snowpark Çam Yolu'na taşındı (eski pist düzeltmeden sonra çok dikti).
   - Modern telesiyej istasyonları (`src/lifts/terminalGeometry.ts`); sandalyeler bullwheel çevresinde döner.
   - Kolajlardan 6 yeni uzak dağ şeridi eklendi.
   - Kırmızı güvenlik ağları (`pisteNets.ts`, `PisteFurniture.tsx`): yumuşak çarpıştırıcı, sert çarpmada düşürür.
     Numaralı pist levhaları ve başlangıç bayrakları da eklendi.
   - **Yapılmadı:** ağaçların referanstaki gibi yoğun, karlı ladinlere dönüştürülmesi (`treeGeometry.ts`,
     `Forest.tsx`) sıradaki iş.

## Bilinen sorunlar / fikirler

- Kuzey duvarı ve doğu/batı yamaçları çok yüksek (vadiden 30–55° ufuk); panorama vadiden yalnız güneyden görünür.
- Panorama fotoğraflarının ışığı gömülü (soldan gün batımı) ve ~180° arayla tekrar ediyor.
- Yakın kaya duvarları hâlâ düz yüzey + doku; gerçek kırıklı geometri yok (seçenek 3).
- Ragdoll'da bağlama açılması (kayak çıkması) yok; ağaç içinde başlayan düşmelerde ilk karede hız sıçraması olabilir.
- NPC'ler çarpışmaz/düşmez; hayalet yalnızca bu tarayıcıda saklanır.
- README "Bilinen eksikler" bölümünde daha fazlası var.
