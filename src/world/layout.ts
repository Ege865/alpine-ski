/**
 * Static resort layout: world dimensions, piste network, lifts, points of interest.
 * Coordinates are metres in the XZ plane. North (summit) is -Z, the village is at +Z.
 * Heights are never stored here – they always come from the terrain.
 */

export const WORLD_SIZE = 4096 // metres, square world centred on origin
export const WORLD_HALF = WORLD_SIZE / 2
export const GRID_RES = 2 // metres per heightfield cell
export const GRID_N = WORLD_SIZE / GRID_RES + 1 // samples per side (2049)
export const PLAY_LIMIT = 1960 // player is kept inside |x|,|z| < PLAY_LIMIT
export const WORLD_SEED = 1847

export type Difficulty = 'green' | 'blue' | 'red' | 'black'

export interface PisteDef {
  id: number
  name: string
  difficulty: Difficulty
  width: number
  /** 0 = follow natural (smoothed) terrain, 1 = terraced cat-track cut into the slope */
  terrace: number
  points: [number, number][]
}

export const DIFFICULTY_INFO: Record<Difficulty, { label: string; color: string; hex: number }> = {
  green: { label: 'Başlangıç', color: '#2fb35a', hex: 0x2fb35a },
  blue: { label: 'Orta', color: '#2a7de1', hex: 0x2a7de1 },
  red: { label: 'İleri', color: '#e0353b', hex: 0xe0353b },
  black: { label: 'Uzman', color: '#15171a', hex: 0x15171a },
}

/** Station anchor points, shared by lifts, pistes and buildings. */
export const STATIONS = {
  villageGondola: [70, 1395] as [number, number],
  midStation: [-175, 150] as [number, number],
  panorama: [-560, -800] as [number, number],
  summit: [-380, -1555] as [number, number],
  beginnerBase: [-430, 1420] as [number, number],
  beginnerTop: [-650, 905] as [number, number],
  eastBase: [735, 960] as [number, number],
  eastTop: [985, -640] as [number, number],
}

export const PISTES: PisteDef[] = [
  {
    id: 1,
    name: 'Çam Yolu',
    difficulty: 'green',
    width: 46,
    terrace: 0.35,
    points: [[-650, 925], [-700, 1040], [-640, 1170], [-540, 1290], [-455, 1390]],
  },
  {
    id: 2,
    name: 'Vadi Yolu',
    difficulty: 'green',
    width: 26,
    terrace: 0.85,
    points: [[-205, 185], [-380, 300], [-560, 450], [-700, 600], [-760, 760], [-720, 930], [-700, 1040]],
  },
  {
    id: 3,
    name: 'Panorama',
    difficulty: 'blue',
    width: 52,
    terrace: 0.25,
    points: [[-150, 190], [30, 380], [150, 640], [80, 900], [170, 1130], [95, 1360]],
  },
  {
    id: 10,
    name: 'Panorama Kuşağı',
    difficulty: 'blue',
    width: 40,
    terrace: 0.55,
    points: [[-600, -760], [-790, -600], [-730, -400], [-530, -200], [-310, 30], [-200, 150]],
  },
  {
    id: 4,
    name: 'Kartal',
    difficulty: 'red',
    width: 38,
    terrace: 0.35,
    points: [[-405, -1520], [-720, -1400], [-990, -1190], [-1030, -920], [-920, -720], [-800, -620]],
  },
  {
    id: 5,
    name: 'Kuzey Duvarı',
    difficulty: 'red',
    width: 40,
    terrace: 0.15,
    points: [[-530, -770], [-340, -600], [-160, -380], [-250, -120], [-160, 130]],
  },
  {
    id: 6,
    name: 'Şeytan Oluğu',
    difficulty: 'black',
    width: 30,
    terrace: 0.05,
    points: [[-345, -1540], [-120, -1360], [100, -1080], [220, -760], [430, -440], [610, -60], [700, 420], [735, 930]],
  },
  {
    id: 7,
    name: 'Doğu Kanadı',
    difficulty: 'red',
    width: 40,
    terrace: 0.2,
    points: [[975, -610], [1170, -320], [1100, 80], [1160, 430], [930, 740], [765, 935]],
  },
  {
    id: 8,
    name: 'Bağlantı',
    difficulty: 'blue',
    width: 30,
    terrace: 0.7,
    points: [[-120, 210], [180, 330], [450, 560], [690, 900]],
  },
  {
    id: 9,
    name: 'Köy Dönüşü',
    difficulty: 'green',
    width: 34,
    terrace: 0.75,
    points: [[750, 990], [540, 1200], [300, 1370], [120, 1430]],
  },
]

export type LiftKind = 'gondola' | 'chair'

export interface LiftDef {
  id: string
  name: string
  kind: LiftKind
  /** station xz positions, bottom first */
  stations: [number, number][]
  stationNames: string[]
  /** carrier speed in m/s along the cable */
  speed: number
  spacing: number
  towerSpacing: number
  /** can the player ride it downhill as well */
  bidirectional: boolean
}

export const LIFTS: LiftDef[] = [
  {
    id: 'gondola',
    name: 'Alpenglühen Gondol',
    kind: 'gondola',
    stations: [STATIONS.villageGondola, STATIONS.midStation, STATIONS.panorama],
    stationNames: ['Köy', 'Orta İstasyon', 'Panorama'],
    speed: 9,
    spacing: 70,
    towerSpacing: 170,
    bidirectional: true,
  },
  {
    id: 'summit',
    name: 'Zirve Telesiyej',
    kind: 'chair',
    stations: [STATIONS.panorama, STATIONS.summit],
    stationNames: ['Panorama', 'Zirve'],
    speed: 6,
    spacing: 32,
    towerSpacing: 120,
    bidirectional: false,
  },
  {
    id: 'beginner',
    name: 'Çam Telesiyej',
    kind: 'chair',
    stations: [STATIONS.beginnerBase, STATIONS.beginnerTop],
    stationNames: ['Köy Batı', 'Çam Tepesi'],
    speed: 5,
    spacing: 26,
    towerSpacing: 100,
    bidirectional: false,
  },
  {
    id: 'east',
    name: 'Doğu Ekspres',
    kind: 'chair',
    stations: [STATIONS.eastBase, STATIONS.eastTop],
    stationNames: ['Doğu Vadi', 'Doğu Sırtı'],
    speed: 6,
    spacing: 32,
    towerSpacing: 130,
    bidirectional: false,
  },
]

export type PoiKind = 'village' | 'restaurant' | 'viewpoint' | 'hidden' | 'station'

export interface PoiDef {
  id: string
  name: string
  kind: PoiKind
  pos: [number, number]
  radius: number
  description: string
}

export const POIS: PoiDef[] = [
  { id: 'village', name: 'Alpenglühen Köyü', kind: 'village', pos: [0, 1560], radius: 260, description: 'Oteller, dağ evleri ve kayak okulu.' },
  { id: 'mid', name: 'Orta İstasyon Restoranı', kind: 'restaurant', pos: [-130, 100], radius: 60, description: 'Gondolun ara durağı, güneşli teras.' },
  { id: 'panorama', name: 'Panorama Kafe', kind: 'restaurant', pos: [-610, -840], radius: 60, description: '2400 m’de buzul manzaralı kafe.' },
  { id: 'summit', name: 'Zirve Seyir Terası', kind: 'viewpoint', pos: [-400, -1600], radius: 70, description: 'Resortun en yüksek noktası.' },
  { id: 'east-view', name: 'Doğu Sırtı Manzarası', kind: 'viewpoint', pos: [1040, -700], radius: 60, description: 'Vadiye bakan rüzgarlı sırt.' },
  { id: 'hut', name: 'Unutulmuş Avcı Kulübesi', kind: 'hidden', pos: [-1010, 260], radius: 45, description: 'Ormanın derinliklerinde eski bir kulübe.' },
  { id: 'lake', name: 'Donmuş Göl', kind: 'hidden', pos: [-1150, 1050], radius: 70, description: 'Karla örtülü sessiz bir göl.' },
  { id: 'eagle', name: 'Kartal Kayası', kind: 'hidden', pos: [260, -1500], radius: 50, description: 'Sırttaki dev kaya çıkıntısı.' },
  { id: 'chapel', name: 'Orman Şapeli', kind: 'hidden', pos: [1350, 700], radius: 45, description: 'Ağaçların arasında küçük bir taş şapel.' },
  { id: 'cornice', name: 'Rüzgar Saçağı', kind: 'hidden', pos: [-1300, -900], radius: 60, description: 'Batı sırtında kar saçağı.' },
]

/** Flat building pads (centre, radius, optional fixed height offset). */
export const FLAT_PADS: { pos: [number, number]; radius: number }[] = [
  { pos: STATIONS.midStation, radius: 70 },
  { pos: STATIONS.panorama, radius: 75 },
  { pos: STATIONS.summit, radius: 55 },
  { pos: STATIONS.beginnerTop, radius: 32 },
  { pos: STATIONS.eastBase, radius: 45 },
  { pos: STATIONS.eastTop, radius: 40 },
  { pos: [-1010, 260], radius: 30 },
  { pos: [1350, 700], radius: 28 },
]

export const VILLAGE = { center: [10, 1580] as [number, number], radius: 340 }
export const LAKE = { center: [-1150, 1050] as [number, number], radius: 85 }

/** spawn: top of the 'Panorama' blue run at the gondola mid station, looking down to the village */
export const START_POS: [number, number] = [-128, 222]
export const START_TARGET: [number, number] = [30, 380]
