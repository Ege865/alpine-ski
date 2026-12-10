# Alpenglühen — Açık Dünya Kayak Simülatörü

React + TypeScript + Three.js + React Three Fiber ile yazılmış, tarayıcıda çalışan bir Alp kayak merkezi simülatörü.
Dünya (arazi, pistler, orman, köy, asansörler), karakter ve sesler çalışma anında prosedürel olarak üretilir; kar, kaya,
ahşap, taş, sıva, çatı, beton, kumaş ve deri yüzeyleri ile kayalar Poly Haven'ın CC0 lisanslı gerçek taramalarıdır.

![Ana menü](docs/screenshots/01-ana-menu.png)

## Çalıştırma

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # tip kontrolü + üretim derlemesi (dist/)
npm run preview    # üretim derlemesini yerelde sun
npm test           # yarış modu mantığının başsız (headless) doğrulaması
```

Dünya üretimi bir Web Worker'da ~1,5 sn sürer; ardından sinematik ana menü açılır.
Masaüstü GPU önerilir (WebGL2). Zayıf donanımda Ayarlar → Kalite → Düşük/Orta seçin.

## Kontroller

| Tuş | İşlev |
| --- | --- |
| W | Hızlan / öne eğil (düzlükte baton itişi) |
| S | Fren (kar sabanı, hızlıyken yan kayma / hokey stop) |
| A / D | Dönüş (kenar açısı, hızla değişen dönüş yarıçapı) |
| Space | Zıpla |
| Shift | Tuck (aerodinamik pozisyon) |
| E / Q | İstasyonda yukarı / aşağı yönlü asansöre bin · yolculukta “sonraki istasyonda in” |
| F (basılı) | Asansör yolculuğunu hızlandır |
| C | 3. şahıs / 1. şahıs kamera |
| G | Yarış hayaletini göster / gizle |
| M | Büyük harita (yarış parkurları listesi → “Başlangıca git”) |
| Fare sürükle / tekerlek | Kamerayı döndür / yakınlaştır |
| R | Başlangıç noktasına dön |
| ESC / P | Duraklat |

## Mimari

```
src/
  world/        dünya üretimi (worker), yükseklik alanı, pist oyma, LOD arazi, uzak dağlar, orman, kayalar, arazi shader'ı
  physics/      kayak fiziği (120 Hz sabit adım, nokta-kütle + kenar tutuşu modeli), ragdoll düşme (PBD)
  player/       oyuncu denetleyicisi, iskelet tabanlı (skinned) kayakçı modeli (SkierModel, skierBody, skierIK),
                poz sistemi (SkierRig arayüzü)
  assets/       Poly Haven varlıklarının ön yüklenmesi (dokular, taranmış kayalar) ve prosedürel yedekler
  dev/          yalnızca geliştirmede: karakter laboratuvarı (/charlab.html)
  camera/       3./1. şahıs kamera, yumuşak geçiş, arazi çarpışması, menü sinematiği
  lifts/        gondol + telesiyej hatları, kablo/direk/sarkma, taşıyıcı animasyonu, binme/inme durum makinesi
  village/      köy, oteller, dağ evleri, restoranlar, tabelalar, pist işaretleri, otopark
  environment/  gökyüzü, güneş/ay, gün döngüsü, hava durumu modeli, ışık, sis, ortam haritası (PMREM),
                fotoğraf tabanlı uzak dağ panoraması (DistantMountains)
  effects/      kayak izleri, kar püskürmesi, kar yağışı
  audio/        Web Audio ile prosedürel ses motoru
  race/         yarış parkurları (kapı yerleşimi), yarış zamanlayıcısı / kapı denetimi, kapı ve start/bitiş kemerleri
  npc/          pistlerde kayan yapay zekâ kayakçılar (havuzlanmış SkierModel'ler)
  ui/           HUD, mini harita, büyük harita, menüler, ayarlar
  game/         zustand oyun durumu, giriş yöneticisi, çalışma zamanı telemetrisi / olay veri yolu
  scene/        R3F sahne kompozisyonu, post-processing
```

Sistemler birbirinden bağımsız bileşenlerdir; `World` tekil nesnesi, `focus/telemetry/events` çalışma zamanı
nesneleri ve zustand deposu üzerinden haberleşir. React yalnızca anlamlı durum değişikliklerinde yeniden çizer;
kare başına veriler doğrudan DOM'a / GPU tamponlarına yazılır.

### Dünya
- 4 × 4 km oynanabilir alan, 2 m çözünürlüklü yükseklik alanı (2049²), 26 km'lik uzak dağ halkası (~51 m ızgara).
- Uzak 3D sıradağlar: kaya payandaları, karla dolu oluklar ve çıkıntılarda tutunan kar; dik yüzlerde üçlü-düzlem
  (triplanar) katmanlı kaya dokusu (`cliff_side`), ağ çözünürlüğünün çok altındaki kaya sırtı/oluk detayı tek bir
  döşenebilir eğim dokusundan (3 okuma) gelir. Halka, tesisten uzaklaştıkça alçalır; böylece fotoğraf panoraması
  tesisin üst yarısından ve vadi çıkışından görünür.
- **Uzak arka plan dağları** (`src/environment/DistantMountains.tsx`): iki dağ fotoğrafı
  (`assets/environment/mountains/`) `tools/build_mountain_backdrop.py` ile işlenir — yalnızca uzak sıradağ bandı
  kırpılır (ön plandaki yamaç, ağaç ve güneş dışarıda kalır), gökyüzü elle izlenip kenara oturtulan sırt çizgisi
  boyunca kesilir, 1024×512 tek bir WebP atlasına (~120 kB) paketlenir. Oyunda 30 km yarıçaplı tek bir silindir
  bant (tek draw call) 8 parçayla (aynalanmış ve farklı yükseklikte) 360° döner; komşu parçalar birbirine geçerek
  yumuşak geçiş yapar, aynalı çiftler aynı sırt yüksekliğinde birleşir — kenarda kesilme/boşluk yok. Bant dünyada
  sabittir (gerçek paralaks, yükseldikçe ufka göre alçalır), yalnızca gökyüzü piksellerine çizilir (gerçek arazi
  her zaman önündedir), çarpışması yoktur ve oyun alanının çok dışındadır. Fotoğrafların gün batımı ışığı
  nötrlenip anlık güneş/gökyüzü ışığıyla yeniden aydınlatılır; sis yoğunluğuna bağlı hava perspektifi, alçakta
  vadi sisi ve güneşe doğru saçılma uygulanır; karlı/sisli havada pus içinde kaybolur.
- Kayak rampaları ve droplar (`src/world/features.ts`): Çam Yolu'nda S/M/L/XL kicker'lı snowpark; pist kenarlarında kırmızı güvenlik ağları, numaralı pist levhaları ve başlangıç bayrakları (`src/world/PisteFurniture.tsx`)
  (dairesel geçiş, masa, parabolik knuckle, iniş eğimi), Bağlantı pistinde dalga (roller) dizisi ve 2,5–8 m
  yüksekliğinde 6 kaya basamağı (drop). Hepsi gerçek arazi yüksekliğine işlenmiştir; fizik ve görsel aynı yüzeyi
  kullanır. Büyük haritada “Rampalar ve droplar” listesiyle ışınlanılabilir; HUD uçuş süresi/mesafe/yükseklik
  gösterir.

![Gerçekçi sıradağlar](docs/screenshots/19-gercekci-siradaglar.png)
![Uzak dağ panoraması](docs/screenshots/20-uzak-dag-panoramasi.png)
![Akşam ışığında panorama](docs/screenshots/21-panorama-aksam.png)
- 10 işaretli pist (yeşil/mavi/kırmızı/siyah), eğimleri zorluk sınırlarına göre kazı-dolgu ile derecelendirilmiş,
  ezilmiş kar (kadife/corduroy) dokusu; pist dışı alanlar, orman rotaları, 5 gizli keşif noktası.
- 4 asansör hattı: 3 istasyonlu gondol (ara istasyonda inilebilir) ve 3 telesiyej.
- ~42 bin ağaç (3 tür, yakında dal kartları + rüzgar salınımı, uzakta düşük LOD), ~25 bin kaya.
- Quadtree LOD arazi (64×64 yamalar, eteklik/skirt dikişleri, LRU önbellek, kare başına inşa bütçesi).

### Fizik
Eğim ivmesi, kinetik kar sürtünmesi (ezilmiş/toz kar), duruşa bağlı hava direnci (tuck), kenar tutuşu ile carving,
yan kayma sürtünmesi, hıza bağlı dönüş yarıçapı, momentum, kar sabanı, baton itişi, sırtlarda havalanma,
iniş darbesi, ağaç/bina/direk çarpışmaları, düşme ve kalkma. Rampanın ucunda (dışbükey kırılma) havalanma, kaya
basamağına çarpma, toz karda daha yumuşak iniş.

**Gerçekçi düşme (ragdoll):** sert çarpışma, dengesiz/sert iniş veya duvara çarpmada kayakçı 25 parçacıklı bir
konum-tabanlı (PBD/Verlet) ragdoll'a geçer: rijit pelvis/göğüs kümeleri, diz menteşesi, omurga/boyun/kol açı
sınırları, kayakların ve batonların gerçek temas sürtünmesi (kayak boyunca kayar, enine tutar), momentum korunumu.
Gövde yuvarlanır, kayar, durur; ardından fall-line'a dik dönerek animasyonla ayağa kalkar.

![Ragdoll düşme](docs/screenshots/22-ragdoll-dusme.png)

### Yarış modu
- 4 parkur: Panorama Dev Slalom (42 kapı), Kuzey Duvarı Slalomu (59 kapı), Kartal Süper-G (26 kapı) ve
  Şeytan Oluğu İnişi (41 kapı, 2,7 km). Kapı aralığı ve sapma genliği disipline göre (SL/GS/SG/DH) değişir;
  kapılar kırmızı/mavi dönüşümlüdür.
- Haritada (M) parkur listesinden “Başlangıca git” ile START kemerinin üstüne ışınlanırsınız; süre start çizgisi
  geçilince başlar, bitiş çizgisinde durur. Kaçırılan her kapı +3 sn ceza. Her parkurun en iyi 5 derecesi
  tarayıcıda (localStorage) saklanır; HUD'da süre, kapı, ceza ve rekor gösterilir.
- Asansöre binmek, ışınlanmak, parkurdan 110 m uzaklaşmak veya R ile sıfırlamak koşuyu iptal eder.
- **Hayalet yarışçı:** her koşu 15 Hz'de kaydedilir (konum, yön ve animasyon pozu). Parkurdaki en iyi koşu
  tarayıcıda saklanır ve sonraki denemelerde saydam mavi bir kayakçı olarak birlikte kayar; her kapıda hayalete göre
  fark (“Kapı 7/42 · −0,42 sn”), bitişte toplam fark gösterilir. Daha hızlı bitirince yeni hayalet kaydedilir.
  G ile gizlenip açılır.

![Hayalet yarışçı](docs/screenshots/23-hayalet-yarisci.png)

![Yarış parkurları](docs/screenshots/16-yaris-parkurlari.png)
![Yarış süresi](docs/screenshots/17-yaris-sure.png)

### NPC kayakçılar
16 yapay zekâ kayakçı rastgele pistlerde, pist zorluğuna ve kendi beceri düzeylerine göre hızla, sinüs biçimli
carving dönüşleriyle kayar; dönüşlerde kenara basar, dönüş geçişlerinde baton dikerler, pist sonunda bekleyip
oyuncudan uzakta bir pist başında yeniden doğarlar. Yalnızca yakındaki en fazla 5 kişi (200 m) tam karakter
modeliyle çizilir, gölgeleri 70 m içinde açılır.

![NPC kayakçılar](docs/screenshots/18-npc-kayakcilar.png)

## Varlıklar ve lisanslar

Gerçek dokular ve kaya taramaları [Poly Haven](https://polyhaven.com) kaynaklıdır ve **CC0** (kamu malı) lisanslıdır:

- Dokular (1k JPG: albedo, OpenGL normal, AO/pürüzlülük/metallik): `snow_02`, `dry_riverbed_rock`, `cliff_side`, `weathered_planks`,
  `wood_planks`, `plastered_wall`, `stone_wall`, `roof_slates_02`, `concrete_wall_004`, `denim_fabric`,
  `jersey_melange`, `fabric_leather_02`
- Kaya modelleri: `namaqualand_boulder_02`, `rock_07`, `rock_09`

`public/assets/polyhaven/` altında hazır gelirler. Yeniden indirmek için `bash scripts/fetch-polyhaven.sh` çalıştırın
(ham taramalar `assets-src/` altına iner, `scripts/prepare-rocks.mjs` meshoptimizer ile oyun LOD'larını üretir).
Dosyalar eksikse oyun otomatik olarak prosedürel dokulara geri döner.

## Bilinen eksikler / sınırlamalar

- **Rapier kullanılmadı.** Kayak hissi için özel bir nokta-kütle + kenar tutuşu modeli, birebir arazi üçgenleri
  üzerinde 120 Hz'de çalışıyor; trimesh üzerinde rijit gövde hem pahalı hem de kayak hissi açısından zayıf.
  Ragdoll da kendi küçük PBD çözücüsüyle yazıldı. Bağlama açılması (kayağın ayaktan çıkması) yok.
- **Gerçek varlıklar yalnızca Poly Haven'dan (CC0).** Ağaç dalları, bark, yollar, tabelalar ve kayakçının ceketi hâlâ
  prosedürel dokuludur (Poly Haven'da kayak ceketi naylonu yok; ağaç gövdeleri dalların arkasında görünmediği için
  kabuk dokusu eklenmedi). Gerçek bir glTF kayakçı modeli `SkierRig` arayüzü (`src/player/pose.ts`) uygulanarak
  tak-çıkar şeklinde değiştirilebilir.
- Kayakçı, 11 kemikli bir iskelete bağlı (skinned) prosedürel bir modeldir: ceket, pantolon ve boyunluk tek parça
  yüzeyler olarak dizde, dirsekte, belde ve omuzda bükülür; şişme ceket dilimleri, fermuar, yansıtıcı bant, diz
  kıvrımları, kask, küresel gözlük camı, eldiven parmakları, bot tokaları ve bağlamalar modellenmiştir. Yüz,
  gerçek kayakçılarda olduğu gibi boyunluk ve gözlükle kapalıdır; yüz/saç modeli yoktur. Taranmış bir insan modeli
  kullanılmadı: Poly Haven insan modeli sunmuyor. Pantolon (twill), boyunluk (örgü) ve eldivenlerin (deri) yüzey
  normali/pürüzlülüğü gerçek kumaş taramalarından gelir. Kumaş simülasyonu yoktur, kıvrımlar geometriye işlenmiştir.
- Karakteri yakından incelemek için geliştirme sunucusunda `/charlab.html` açılabilir (sürükle: döndür, tekerlek:
  yakınlaş; `?crouch=0.6&edge=0.4&tuck=1&sitting=1` gibi parametrelerle poz verilebilir).
- Taranmış kayalar üç LOD ile çizilir: ~90 m içindekiler ~2000 üçgenlik ayrı bir yakın-alan ağına taşınır,
  hücreler ~300 / ~80 üçgenlik sürümleri kullanır.
- NPC kayakçılar sabit bir sinüs çizgisini izler: oyuncuyla ya da birbirleriyle çarpışmazlar, düşmezler, asansöre
  binmezler; 8 farklı kıyafet rengi paylaşılır. Uzaktakiler hiç çizilmez (uzak LOD/impostor yok).
- Yarış modunda çevrimiçi sıralama ve kapıya çarpma fiziği yok; hayalet yalnızca bu tarayıcıda saklanır. Kapı direkleri
  oyuncuyla çarpışmaz (yalnızca start/bitiş kemeri kuleleri çarpışır). Kayak okulu yok.
- Uzak dağ fotoğraflarının ışığı fotoğrafa gömülüdür (soldan gün batımı); doygunluk azaltılıp anlık ışıkla
  yeniden boyanarak nötrlenir, ama güneş ters taraftayken gölgeler fotoğraftaki yönde kalır. Panorama 2 fotoğraftan
  türetildiği için 360°'de aynı zirveler aynalanmış/ölçeklenmiş olarak ~180° arayla tekrar eder. Kuzey duvarı ve
  doğu/batı yamaçları çok yüksek olduğundan panorama vadinin dibinden yalnızca güney çıkışından görünür.
- Asansör istasyon binaları sade; bekleme alanı ve turnike animasyonu yok.
- Bazı terraslı pistlerin kenar şevleri uzaktan fazla belirgin görünüyor.
- Performans yalnızca yazılımsal (SwiftShader) WebGL ile test edildi; gerçek GPU'da FPS ölçümü yapılmadı.
  Yüksek kalitede sahne yaklaşık 500 draw call ve ~4 M üçgen içerir; yakında görünen her NPC buna ~48 draw call
  ve ~53 bin üçgen ekler (karakterin sabit parçaları malzeme başına tek ağda birleştirilir).
