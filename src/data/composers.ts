import { books, catalog, getArtUrl, getAudioUrl, hash01 } from './library';
import type {
  Bilingual,
  BookRecord,
  ComposerProfile,
  CustomComposerRecord,
  PhysicalBookSpec,
  ScoreAssetItem,
  ScoresManifestData,
} from '../types';

interface ComposerMetaSeed {
  id: string;
  name: Bilingual;
  shortName: Bilingual;
  birthYear: number;
  deathYear?: number;
  era: number;
  portraitKey?: string;
  portraitUrl?: string;
  portraitStatus?: 'pending-ai' | 'ready';
  isCustom?: boolean;
  matchEn: string[];
}

interface EraStylePreset {
  spines: string[];
  lightIndices?: number[];
  goldDark: string;
  goldLight: string;
  inkDark: string;
  inkLight: string;
  binding: 'leather' | 'cloth' | 'quarter' | 'artboard';
  raisedBands: number;
  edgeFinish: 'gilt' | 'aged' | 'deckle' | 'cream';
}

/**
 * Researched Western Classical Music Era Aesthetics harmonized within Baldur's Gate 3 Obsidian & Antique Gold:
 *  0 Medieval    — Gothic illuminated manuscripts: cathedral obsidian, ruby oxblood, stained-glass sapphire + heavy gold leaf
 *  1 Renaissance — Venetian velvet & humanism: crimson velvet, cypress olive, Tuscan umber, royal plum + Venetian gold
 *  2 Baroque     — Chiaroscuro imperial courts: pitch ebony, royal burgundy, court navy, emerald damask + radiant royal gold
 *  3 Classical   — Enlightenment Neoclassicism: Wedgwood slate blue, marble alabaster, sage & pewter + restrained champagne gold
 *  4 Romantic    — Sublime nocturne & passion: stormy indigo, blood-velvet crimson, twilight plum, misty pine + burnished brass
 *  5 Modern 20th — Bauhaus / Impressionist twilight: jet obsidian, industrial graphite, petrol teal, Bauhaus vermilion, titanium stone
 */
const ERA_BG3_STYLES: Record<number, EraStylePreset> = {
  0: {
    spines: ['#17151a', '#43181e', '#162238', '#251f1b', '#26232b'],
    goldDark: '#d8b366',
    goldLight: '#8a6830',
    inkDark: '#f3e4c2',
    inkLight: '#19171b',
    binding: 'leather',
    raisedBands: 5,
    edgeFinish: 'gilt',
  },
  1: {
    spines: ['#561e24', '#1d3027', '#37241a', '#311c2b', '#202832'],
    goldDark: '#d9b56c',
    goldLight: '#8a6830',
    inkDark: '#f4e8cd',
    inkLight: '#19171b',
    binding: 'cloth',
    raisedBands: 4,
    edgeFinish: 'gilt',
  },
  2: {
    spines: ['#121116', '#4c151c', '#132033', '#122923', '#1d1816'],
    goldDark: '#eccb7e',
    goldLight: '#947133',
    inkDark: '#f8ebd0',
    inkLight: '#161418',
    binding: 'leather',
    raisedBands: 5,
    edgeFinish: 'gilt',
  },
  3: {
    spines: ['#283c4e', '#23262c', '#dedad0', '#253631', '#363b42'],
    lightIndices: [2],
    goldDark: '#d0b376',
    goldLight: '#8c6d3b',
    inkDark: '#f1eadc',
    inkLight: '#19181b',
    binding: 'cloth',
    raisedBands: 0,
    edgeFinish: 'cream',
  },
  4: {
    spines: ['#182034', '#4b1720', '#2b1d2f', '#172924', '#242730'],
    goldDark: '#d3aa60',
    goldLight: '#8a6832',
    inkDark: '#f2e5cb',
    inkLight: '#18171c',
    binding: 'leather',
    raisedBands: 4,
    edgeFinish: 'gilt',
  },
  5: {
    spines: ['#121317', '#1b353e', '#282b33', '#5e201f', '#cbc8bf'],
    lightIndices: [4],
    goldDark: '#d4c298',
    goldLight: '#7a6138',
    inkDark: '#f2ede2',
    inkLight: '#141519',
    binding: 'artboard',
    raisedBands: 0,
    edgeFinish: 'cream',
  },
};

const COMPOSER_SEEDS: ComposerMetaSeed[] = [
  {
    id: 'guido',
    name: ['阿雷佐的圭多（传谱）', 'Guido of Arezzo (trans.)'],
    shortName: ['圭多', 'Guido'],
    birthYear: 991,
    deathYear: 1033,
    era: 0,
    portraitKey: 'med2',
    matchEn: ['Anonymous, transmitted by Guido of Arezzo'],
  },
  {
    id: 'chant-anon',
    name: ['中世纪圣咏（佚名）', 'Medieval Chant (Anonymous)'],
    shortName: ['圣咏佚名', 'Gregorian'],
    birthYear: 1050,
    era: 0,
    portraitKey: 'april',
    matchEn: ['Anonymous'],
  },
  {
    id: 'hildegard',
    name: ['宾根的希尔德加德', 'Hildegard of Bingen'],
    shortName: ['希尔德加德', 'Hildegard'],
    birthYear: 1098,
    deathYear: 1179,
    era: 0,
    portraitKey: 'hildegard',
    matchEn: ['Hildegard of Bingen'],
  },
  {
    id: 'ventadorn',
    name: ['文塔多恩的贝尔纳', 'Bernart de Ventadorn'],
    shortName: ['贝尔纳', 'Ventadorn'],
    birthYear: 1135,
    deathYear: 1194,
    era: 0,
    portraitKey: 'med1',
    matchEn: ['Bernart de Ventadorn'],
  },
  {
    id: 'leonin',
    name: ['莱奥南', 'Léonin'],
    shortName: ['莱奥南', 'Léonin'],
    birthYear: 1150,
    deathYear: 1201,
    era: 0,
    portraitKey: 'med2',
    matchEn: ['Attributed to Léonin'],
  },
  {
    id: 'dia',
    name: ['迪亚伯爵夫人', 'Comtessa de Dia'],
    shortName: ['迪亚夫人', 'de Dia'],
    birthYear: 1160,
    deathYear: 1212,
    era: 0,
    portraitKey: 'unicorn',
    matchEn: ['Comtessa de Dia'],
  },
  {
    id: 'perotin',
    name: ['佩罗坦', 'Pérotin'],
    shortName: ['佩罗坦', 'Pérotin'],
    birthYear: 1165,
    deathYear: 1230,
    era: 0,
    portraitKey: 'med1',
    matchEn: ['Attributed to Pérotin'],
  },
  {
    id: 'vogelweide',
    name: ['瓦尔特·冯·德·福格尔魏德', 'Walther von der Vogelweide'],
    shortName: ['瓦尔特', 'Walther'],
    birthYear: 1170,
    deathYear: 1230,
    era: 0,
    portraitKey: 'med1',
    matchEn: ['Walther von der Vogelweide'],
  },
  {
    id: 'alfonso-x',
    name: ['阿方索十世宫廷编集', 'Court of Alfonso X'],
    shortName: ['阿方索十世', 'Alfonso X'],
    birthYear: 1221,
    deathYear: 1284,
    era: 0,
    portraitKey: 'med1',
    matchEn: ['Court of Alfonso X'],
  },
  {
    id: 'anon-english',
    name: ['英格兰佚名作曲家', 'Anonymous English Master'],
    shortName: ['英格兰佚名', 'English'],
    birthYear: 1230,
    era: 0,
    portraitKey: 'april',
    matchEn: ['Anonymous English composer'],
  },
  {
    id: 'adam-halle',
    name: ['亚当·德·拉阿勒', 'Adam de la Halle'],
    shortName: ['拉阿勒', 'de la Halle'],
    birthYear: 1245,
    deathYear: 1288,
    era: 0,
    portraitKey: 'unicorn',
    matchEn: ['Adam de la Halle'],
  },
  {
    id: 'machaut',
    name: ['纪尧姆·德·马肖', 'Guillaume de Machaut'],
    shortName: ['马肖', 'Machaut'],
    birthYear: 1300,
    deathYear: 1377,
    era: 0,
    portraitKey: 'machaut',
    matchEn: ['Guillaume de Machaut'],
  },
  {
    id: 'landini',
    name: ['弗朗切斯科·兰迪尼', 'Francesco Landini'],
    shortName: ['兰迪尼', 'Landini'],
    birthYear: 1325,
    deathYear: 1397,
    era: 0,
    portraitKey: 'med2',
    matchEn: ['Francesco Landini'],
  },
  {
    id: 'dunstaple',
    name: ['约翰·邓斯泰布尔', 'John Dunstaple'],
    shortName: ['邓斯泰布尔', 'Dunstaple'],
    birthYear: 1390,
    deathYear: 1453,
    era: 1,
    portraitKey: 'ren1',
    matchEn: ['John Dunstaple'],
  },
  {
    id: 'dufay',
    name: ['纪尧姆·杜费', 'Guillaume Du Fay'],
    shortName: ['杜费', 'Du Fay'],
    birthYear: 1397,
    deathYear: 1474,
    era: 1,
    portraitKey: 'ren1',
    matchEn: ['Guillaume Du Fay'],
  },
  {
    id: 'binchois',
    name: ['吉尔·班舒瓦', 'Gilles Binchois'],
    shortName: ['班舒瓦', 'Binchois'],
    birthYear: 1400,
    deathYear: 1460,
    era: 1,
    portraitKey: 'ren1',
    matchEn: ['Gilles Binchois'],
  },
  {
    id: 'ockeghem',
    name: ['约翰内斯·奥克冈', 'Johannes Ockeghem'],
    shortName: ['奥克冈', 'Ockeghem'],
    birthYear: 1410,
    deathYear: 1497,
    era: 1,
    portraitKey: 'ren1',
    matchEn: ['Johannes Ockeghem'],
  },
  {
    id: 'josquin',
    name: ['若斯坎·德·普雷', 'Josquin des Prez'],
    shortName: ['若斯坎', 'Josquin'],
    birthYear: 1450,
    deathYear: 1521,
    era: 1,
    portraitKey: 'josquin',
    matchEn: ['Josquin des Prez', 'Attributed to Josquin des Prez'],
  },
  {
    id: 'janequin',
    name: ['克莱芒·雅内坎', 'Clément Janequin'],
    shortName: ['雅内坎', 'Janequin'],
    birthYear: 1485,
    deathYear: 1558,
    era: 1,
    portraitKey: 'spring',
    matchEn: ['Clément Janequin'],
  },
  {
    id: 'tallis',
    name: ['托马斯·塔利斯', 'Thomas Tallis'],
    shortName: ['塔利斯', 'Tallis'],
    birthYear: 1505,
    deathYear: 1585,
    era: 1,
    portraitKey: 'ren1',
    matchEn: ['Thomas Tallis'],
  },
  {
    id: 'arcadelt',
    name: ['雅克·阿卡代尔特', 'Jacques Arcadelt'],
    shortName: ['阿卡代尔特', 'Arcadelt'],
    birthYear: 1507,
    deathYear: 1568,
    era: 1,
    portraitKey: 'lute',
    matchEn: ['Jacques Arcadelt'],
  },
  {
    id: 'palestrina',
    name: ['帕莱斯特里纳', 'Giovanni Pierluigi da Palestrina'],
    shortName: ['帕莱斯特里纳', 'Palestrina'],
    birthYear: 1525,
    deathYear: 1594,
    era: 1,
    portraitKey: 'palestrina',
    matchEn: ['Giovanni Pierluigi da Palestrina'],
  },
  {
    id: 'lasso',
    name: ['奥兰多·迪·拉索', 'Orlando di Lasso'],
    shortName: ['拉索', 'Lasso'],
    birthYear: 1532,
    deathYear: 1594,
    era: 1,
    portraitKey: 'ren1',
    matchEn: ['Orlando di Lasso'],
  },
  {
    id: 'english-trad',
    name: ['英格兰传统曲调', 'Traditional English Melody'],
    shortName: ['英格兰传统', 'Greensleeves'],
    birthYear: 1540,
    era: 1,
    portraitKey: 'ren1',
    matchEn: ['Traditional English melody'],
  },
  {
    id: 'victoria',
    name: ['维多利亚', 'Tomás Luis de Victoria'],
    shortName: ['维多利亚', 'Victoria'],
    birthYear: 1548,
    deathYear: 1611,
    era: 1,
    portraitKey: 'hunters',
    matchEn: ['Tomás Luis de Victoria'],
  },
  {
    id: 'gabrieli',
    name: ['乔瓦尼·加布里埃利', 'Giovanni Gabrieli'],
    shortName: ['加布里埃利', 'Gabrieli'],
    birthYear: 1554,
    deathYear: 1612,
    era: 1,
    portraitKey: 'spring',
    matchEn: ['Giovanni Gabrieli'],
  },
  {
    id: 'morley',
    name: ['托马斯·莫利', 'Thomas Morley'],
    shortName: ['莫利', 'Morley'],
    birthYear: 1557,
    deathYear: 1602,
    era: 1,
    portraitKey: 'lute',
    matchEn: ['Thomas Morley'],
  },
  {
    id: 'dowland',
    name: ['约翰·道兰', 'John Dowland'],
    shortName: ['道兰', 'Dowland'],
    birthYear: 1563,
    deathYear: 1626,
    era: 1,
    portraitKey: 'ren2',
    matchEn: ['John Dowland'],
  },
  {
    id: 'monteverdi',
    name: ['克劳迪奥·蒙特威尔第', 'Claudio Monteverdi'],
    shortName: ['蒙特威尔第', 'Monteverdi'],
    birthYear: 1567,
    deathYear: 1643,
    era: 2,
    portraitKey: 'concert',
    matchEn: ['Claudio Monteverdi'],
  },
  {
    id: 'corelli',
    name: ['阿尔坎杰洛·科雷利', 'Arcangelo Corelli'],
    shortName: ['科雷利', 'Corelli'],
    birthYear: 1653,
    deathYear: 1713,
    era: 2,
    portraitKey: 'concert',
    matchEn: ['Arcangelo Corelli'],
  },
  {
    id: 'purcell',
    name: ['亨利·普赛尔', 'Henry Purcell'],
    shortName: ['普赛尔', 'Purcell'],
    birthYear: 1659,
    deathYear: 1695,
    era: 2,
    portraitKey: 'concert',
    matchEn: ['Henry Purcell'],
  },
  {
    id: 'couperin',
    name: ['弗朗索瓦·库普兰', 'François Couperin'],
    shortName: ['库普兰', 'Couperin'],
    birthYear: 1668,
    deathYear: 1733,
    era: 2,
    portraitKey: 'lute',
    matchEn: ['François Couperin'],
  },
  {
    id: 'vivaldi',
    name: ['安东尼奥·维瓦尔第', 'Antonio Vivaldi'],
    shortName: ['维瓦尔第', 'Vivaldi'],
    birthYear: 1678,
    deathYear: 1741,
    era: 2,
    portraitKey: 'spring',
    matchEn: ['Antonio Vivaldi'],
  },
  {
    id: 'rameau',
    name: ['让-菲利普·拉莫', 'Jean-Philippe Rameau'],
    shortName: ['拉莫', 'Rameau'],
    birthYear: 1683,
    deathYear: 1764,
    era: 2,
    portraitKey: 'concert',
    matchEn: ['Jean-Philippe Rameau'],
  },
  {
    id: 'bach',
    name: ['约翰·塞巴斯蒂安·巴赫', 'Johann Sebastian Bach'],
    shortName: ['巴赫', 'J. S. Bach'],
    birthYear: 1685,
    deathYear: 1750,
    era: 2,
    portraitKey: 'bach',
    matchEn: ['Johann Sebastian Bach'],
  },
  {
    id: 'handel',
    name: ['乔治·弗里德里希·亨德尔', 'George Frideric Handel'],
    shortName: ['亨德尔', 'Handel'],
    birthYear: 1685,
    deathYear: 1759,
    era: 2,
    portraitKey: 'bar2',
    matchEn: ['George Frideric Handel'],
  },
  {
    id: 'gluck',
    name: ['克里斯托夫·格鲁克', 'Christoph Willibald Gluck'],
    shortName: ['格鲁克', 'Gluck'],
    birthYear: 1714,
    deathYear: 1787,
    era: 3,
    portraitKey: 'pic1',
    matchEn: ['Christoph Willibald Gluck'],
  },
  {
    id: 'haydn',
    name: ['约瑟夫·海顿', 'Joseph Haydn'],
    shortName: ['海顿', 'Haydn'],
    birthYear: 1732,
    deathYear: 1809,
    era: 3,
    portraitKey: 'pic1',
    matchEn: ['Joseph Haydn'],
  },
  {
    id: 'mozart',
    name: ['沃尔夫冈·阿玛多伊斯·莫扎特', 'Wolfgang Amadeus Mozart'],
    shortName: ['莫扎特', 'Mozart'],
    birthYear: 1756,
    deathYear: 1791,
    era: 3,
    portraitKey: 'mozart',
    matchEn: ['Wolfgang Amadeus Mozart'],
  },
  {
    id: 'beethoven',
    name: ['路德维希·范·贝多芬', 'Ludwig van Beethoven'],
    shortName: ['贝多芬', 'Beethoven'],
    birthYear: 1770,
    deathYear: 1827,
    era: 3,
    portraitKey: 'beethoven',
    matchEn: ['Ludwig van Beethoven'],
  },
  {
    id: 'schubert',
    name: ['弗朗茨·舒伯特', 'Franz Schubert'],
    shortName: ['舒伯特', 'Schubert'],
    birthYear: 1797,
    deathYear: 1828,
    era: 4,
    portraitKey: 'schubert',
    matchEn: ['Franz Schubert'],
  },
  {
    id: 'berlioz',
    name: ['埃克托·柏辽兹', 'Hector Berlioz'],
    shortName: ['柏辽兹', 'Berlioz'],
    birthYear: 1803,
    deathYear: 1869,
    era: 4,
    portraitKey: 'wanderer',
    matchEn: ['Hector Berlioz'],
  },
  {
    id: 'mendelssohn',
    name: ['费利克斯·门德尔松', 'Felix Mendelssohn'],
    shortName: ['门德尔松', 'Mendelssohn'],
    birthYear: 1809,
    deathYear: 1847,
    era: 4,
    portraitKey: 'pic1',
    matchEn: ['Felix Mendelssohn'],
  },
  {
    id: 'chopin',
    name: ['弗雷德里克·肖邦', 'Frédéric Chopin'],
    shortName: ['肖邦', 'Chopin'],
    birthYear: 1810,
    deathYear: 1849,
    era: 4,
    portraitKey: 'chopin',
    matchEn: ['Frédéric Chopin'],
  },
  {
    id: 'schumann',
    name: ['罗伯特·舒曼', 'Robert Schumann'],
    shortName: ['舒曼', 'Schumann'],
    birthYear: 1810,
    deathYear: 1856,
    era: 4,
    portraitKey: 'pic1',
    matchEn: ['Robert Schumann'],
  },
  {
    id: 'liszt',
    name: ['弗朗茨·李斯特', 'Franz Liszt'],
    shortName: ['李斯特', 'Liszt'],
    birthYear: 1811,
    deathYear: 1886,
    era: 4,
    portraitKey: 'starry',
    matchEn: ['Franz Liszt'],
  },
  {
    id: 'clara-schumann',
    name: ['克拉拉·舒曼', 'Clara Schumann'],
    shortName: ['克拉拉·舒曼', 'C. Schumann'],
    birthYear: 1819,
    deathYear: 1896,
    era: 4,
    portraitKey: 'pic1',
    matchEn: ['Clara Schumann'],
  },
  {
    id: 'brahms',
    name: ['约翰内斯·勃拉姆斯', 'Johannes Brahms'],
    shortName: ['勃拉姆斯', 'Brahms'],
    birthYear: 1833,
    deathYear: 1897,
    era: 4,
    portraitKey: 'brahms',
    matchEn: ['Johannes Brahms'],
  },
  {
    id: 'saint-saens',
    name: ['卡米尔·圣桑', 'Camille Saint-Saëns'],
    shortName: ['圣桑', 'Saint-Saëns'],
    birthYear: 1835,
    deathYear: 1921,
    era: 4,
    portraitKey: 'hunters',
    matchEn: ['Camille Saint-Saëns'],
  },
  {
    id: 'mussorgsky',
    name: ['莫杰斯特·穆索尔斯基', 'Modest Mussorgsky'],
    shortName: ['穆索尔斯基', 'Mussorgsky'],
    birthYear: 1839,
    deathYear: 1881,
    era: 4,
    portraitKey: 'wanderer',
    matchEn: ['Modest Mussorgsky'],
  },
  {
    id: 'tchaikovsky',
    name: ['彼得·伊里奇·柴科夫斯基', 'Pyotr Ilyich Tchaikovsky'],
    shortName: ['柴科夫斯基', 'Tchaikovsky'],
    birthYear: 1840,
    deathYear: 1893,
    era: 4,
    portraitKey: 'starry',
    matchEn: ['Pyotr Ilyich Tchaikovsky'],
  },
  {
    id: 'dvorak',
    name: ['安东宁·德沃夏克', 'Antonín Dvořák'],
    shortName: ['德沃夏克', 'Dvořák'],
    birthYear: 1841,
    deathYear: 1904,
    era: 4,
    portraitKey: 'wanderer',
    matchEn: ['Antonín Dvořák'],
  },
  {
    id: 'grieg',
    name: ['爱德华·格里格', 'Edvard Grieg'],
    shortName: ['格里格', 'Grieg'],
    birthYear: 1843,
    deathYear: 1907,
    era: 4,
    portraitKey: 'hunters',
    matchEn: ['Edvard Grieg'],
  },
  {
    id: 'mahler',
    name: ['古斯塔夫·马勒', 'Gustav Mahler'],
    shortName: ['马勒', 'Mahler'],
    birthYear: 1860,
    deathYear: 1911,
    era: 5,
    portraitKey: 'wanderer',
    matchEn: ['Gustav Mahler'],
  },
  {
    id: 'debussy',
    name: ['克洛德·德彪西', 'Claude Debussy'],
    shortName: ['德彪西', 'Debussy'],
    birthYear: 1862,
    deathYear: 1918,
    era: 5,
    portraitKey: 'mod1',
    matchEn: ['Claude Debussy'],
  },
  {
    id: 'joplin',
    name: ['斯科特·乔普林', 'Scott Joplin'],
    shortName: ['乔普林', 'Joplin'],
    birthYear: 1868,
    deathYear: 1917,
    era: 5,
    portraitKey: 'mod2',
    matchEn: ['Scott Joplin'],
  },
  {
    id: 'rachmaninoff',
    name: ['谢尔盖·拉赫玛尼诺夫', 'Sergei Rachmaninoff'],
    shortName: ['拉赫玛尼诺夫', 'Rachmaninoff'],
    birthYear: 1873,
    deathYear: 1943,
    era: 5,
    portraitKey: 'starry',
    matchEn: ['Sergei Rachmaninoff'],
  },
  {
    id: 'ravel',
    name: ['莫里斯·拉威尔', 'Maurice Ravel'],
    shortName: ['拉威尔', 'Ravel'],
    birthYear: 1875,
    deathYear: 1937,
    era: 5,
    portraitKey: 'sunrise',
    matchEn: ['Maurice Ravel'],
  },
  {
    id: 'bartok',
    name: ['贝拉·巴托克', 'Béla Bartók'],
    shortName: ['巴托克', 'Bartók'],
    birthYear: 1881,
    deathYear: 1945,
    era: 5,
    portraitKey: 'wave',
    matchEn: ['Béla Bartók'],
  },
  {
    id: 'stravinsky',
    name: ['伊戈尔·斯特拉文斯基', 'Igor Stravinsky'],
    shortName: ['斯特拉文斯基', 'Stravinsky'],
    birthYear: 1882,
    deathYear: 1971,
    era: 5,
    portraitKey: 'wave',
    matchEn: ['Igor Stravinsky'],
  },
  {
    id: 'webern',
    name: ['安东·韦伯恩', 'Anton Webern'],
    shortName: ['韦伯恩', 'Webern'],
    birthYear: 1883,
    deathYear: 1945,
    era: 5,
    portraitKey: 'starry',
    matchEn: ['Anton Webern'],
  },
  {
    id: 'price',
    name: ['弗洛伦斯·普赖斯', 'Florence Price'],
    shortName: ['普赖斯', 'F. Price'],
    birthYear: 1887,
    deathYear: 1953,
    era: 5,
    portraitKey: 'sunrise',
    matchEn: ['Florence Price'],
  },
  {
    id: 'prokofiev',
    name: ['谢尔盖·普罗科菲耶夫', 'Sergei Prokofiev'],
    shortName: ['普罗科菲耶夫', 'Prokofiev'],
    birthYear: 1891,
    deathYear: 1953,
    era: 5,
    portraitKey: 'wave',
    matchEn: ['Sergei Prokofiev'],
  },
  {
    id: 'gershwin',
    name: ['乔治·格什温', 'George Gershwin'],
    shortName: ['格什温', 'Gershwin'],
    birthYear: 1898,
    deathYear: 1937,
    era: 5,
    portraitKey: 'starry',
    matchEn: ['George Gershwin'],
  },
  {
    id: 'shostakovich',
    name: ['德米特里·肖斯塔科维奇', 'Dmitri Shostakovich'],
    shortName: ['肖斯塔科维奇', 'Shostakovich'],
    birthYear: 1906,
    deathYear: 1975,
    era: 5,
    portraitKey: 'wanderer',
    matchEn: ['Dmitri Shostakovich'],
  },
  {
    id: 'messiaen',
    name: ['奥利维埃·梅西安', 'Olivier Messiaen'],
    shortName: ['梅西安', 'Messiaen'],
    birthYear: 1908,
    deathYear: 1992,
    era: 5,
    portraitKey: 'sunrise',
    matchEn: ['Olivier Messiaen'],
  },
  {
    id: 'britten',
    name: ['本杰明·布里顿', 'Benjamin Britten'],
    shortName: ['布里顿', 'Britten'],
    birthYear: 1913,
    deathYear: 1976,
    era: 5,
    portraitKey: 'wave',
    matchEn: ['Benjamin Britten'],
  },
  {
    id: 'ligeti',
    name: ['捷尔吉·利盖蒂', 'György Ligeti'],
    shortName: ['利盖蒂', 'Ligeti'],
    birthYear: 1923,
    deathYear: 2006,
    era: 5,
    portraitKey: 'starry',
    matchEn: ['György Ligeti'],
  },
  {
    id: 'reich',
    name: ['史蒂夫·赖希', 'Steve Reich'],
    shortName: ['赖希', 'Steve Reich'],
    birthYear: 1936,
    era: 5,
    portraitKey: 'sunrise',
    matchEn: ['Steve Reich'],
  },
];

function legacyBookToScoreItem(book: BookRecord, composerId: string, order: number): ScoreAssetItem {
  const audioUrl = getAudioUrl(book.id);
  const dur = catalog.durations[book.id];
  const tags: string[] = [];
  if (book.svg) tags.push('SVG 谱例');
  if (audioUrl) tags.push('含音频');
  if (!book.svg) tags.push('乐曲导析');

  return {
    id: book.id,
    composerId,
    order,
    title: book.title,
    subtitle: book.phrase ?? (book.subtitle ? [book.subtitle, book.subtitle] : book.year),
    yearLabel: book.year,
    format: book.svg ? 'svg' : 'image',
    fileUrl: book.svg || getArtUrl(book.img),
    coverUrl: getArtUrl(book.img),
    audioUrl: audioUrl ?? undefined,
    audioDurationSec: dur,
    citationUrl: book.citation || book.ref?.[1],
    analysisText: book.paras[0] ?? book.desc,
    tags,
    legacyBook: book,
  };
}

let cachedManifest: ScoresManifestData = {
  version: 2,
  updatedAt: new Date().toISOString(),
  customComposers: [],
  composerOrderOverrides: {},
  scoreOrderOverrides: {},
  extraScores: [],
};

export async function loadScoresManifest(): Promise<ScoresManifestData> {
  try {
    const res = await fetch(`data/scores-manifest.json?t=${Date.now()}`, { cache: 'no-store' });
    if (res.ok) {
      const json = (await res.json()) as ScoresManifestData;
      if (json && Array.isArray(json.extraScores)) {
        cachedManifest = {
          version: json.version ?? 2,
          updatedAt: json.updatedAt ?? new Date().toISOString(),
          customComposers: Array.isArray(json.customComposers) ? json.customComposers : [],
          composerOrderOverrides: json.composerOrderOverrides ?? {},
          scoreOrderOverrides: json.scoreOrderOverrides ?? {},
          extraScores: json.extraScores,
        };
      }
    }
  } catch {
    // Fallback cleanly to empty manifest if offline
  }
  return cachedManifest;
}

export function getCachedManifest(): ScoresManifestData {
  return cachedManifest;
}

export function setCachedManifest(next: ScoresManifestData): void {
  cachedManifest = next;
}

/**
 * Builds the canonical 69 composers + any admin-created customComposers sorted strictly
 * chronologically by birth year, aggregating all 96 legacy works + uploaded scores.
 */
export function buildComposerCatalog(manifest: ScoresManifestData = cachedManifest): ComposerProfile[] {
  const byEn = new Map<string, ComposerMetaSeed>();
  for (const seed of COMPOSER_SEEDS) {
    for (const key of seed.matchEn) {
      byEn.set(key.toLowerCase(), seed);
    }
  }

  const groupedLegacy = new Map<string, BookRecord[]>();
  for (const b of books) {
    const seed = byEn.get(b.composer[1].toLowerCase());
    const cid = seed ? seed.id : 'chant-anon';
    const arr = groupedLegacy.get(cid) ?? [];
    arr.push(b);
    groupedLegacy.set(cid, arr);
  }

  const extraByComposer = new Map<string, ScoreAssetItem[]>();
  for (const raw of manifest.extraScores ?? []) {
    const arr = extraByComposer.get(raw.composerId) ?? [];
    arr.push({ ...raw, isUploaded: true });
    extraByComposer.set(raw.composerId, arr);
  }

  // Merge admin-created custom composers cleanly (avoiding duplicate IDs)
  const existingIds = new Set(COMPOSER_SEEDS.map((s) => s.id));
  const customSeeds: ComposerMetaSeed[] = (manifest.customComposers ?? [])
    .filter((c: CustomComposerRecord) => c && c.id && !existingIds.has(c.id))
    .map((c: CustomComposerRecord) => ({
      id: c.id,
      name: c.name,
      shortName: c.shortName,
      birthYear: c.birthYear,
      deathYear: c.deathYear,
      era: c.era,
      portraitUrl: c.portraitUrl,
      portraitStatus: c.portraitUrl ? 'ready' : (c.portraitStatus ?? 'pending-ai'),
      isCustom: true,
      matchEn: [],
    }));

  const sortedSeeds = [...COMPOSER_SEEDS, ...customSeeds].sort((a, b) => a.birthYear - b.birthYear);

  return sortedSeeds.map((seed, idx) => {
    const legacyList = (groupedLegacy.get(seed.id) ?? []).map((b, i) =>
      legacyBookToScoreItem(b, seed.id, i + 100)
    );
    const uploadedList = extraByComposer.get(seed.id) ?? [];

    const combinedMap = new Map<string, ScoreAssetItem>();
    for (const s of uploadedList) combinedMap.set(s.id, s);
    for (const s of legacyList) {
      if (!combinedMap.has(s.id)) combinedMap.set(s.id, s);
    }

    let orderedScores = [...combinedMap.values()];
    const overrideIds = manifest.scoreOrderOverrides?.[seed.id];
    if (overrideIds && overrideIds.length > 0) {
      const rank = new Map<string, number>();
      overrideIds.forEach((id, r) => rank.set(id, r));
      orderedScores.sort((a, b) => {
        const ra = rank.has(a.id) ? rank.get(a.id)! : 10000 + a.order;
        const rb = rank.has(b.id) ? rank.get(b.id)! : 10000 + b.order;
        return ra - rb;
      });
    } else {
      orderedScores.sort((a, b) => a.order - b.order);
    }
    orderedScores = orderedScores.map((s, order) => ({ ...s, order }));

    const lifespanLabel = seed.deathYear
      ? `${seed.birthYear}–${seed.deathYear}`
      : seed.birthYear >= 1920
        ? `${seed.birthYear}–`
        : `c. ${seed.birthYear}`;

    const eraStyle = ERA_BG3_STYLES[seed.era] ?? ERA_BG3_STYLES[2];
    const eraSlot = idx % eraStyle.spines.length;
    const spineColor = eraStyle.spines[eraSlot];
    const isLight = Boolean(eraStyle.lightIndices?.includes(eraSlot));
    const ink = isLight ? eraStyle.inkLight : eraStyle.inkDark;
    const accentGold = isLight ? eraStyle.goldLight : eraStyle.goldDark;
    const resolvedPortraitUrl = seed.portraitUrl || (seed.portraitKey ? getArtUrl(seed.portraitKey) : undefined);

    return {
      id: seed.id,
      index: idx,
      name: seed.name,
      shortName: seed.shortName,
      birthYear: seed.birthYear,
      deathYear: seed.deathYear,
      lifespanLabel,
      era: seed.era,
      portraitKey: seed.portraitKey,
      portraitUrl: resolvedPortraitUrl,
      portraitStatus: resolvedPortraitUrl ? 'ready' : (seed.portraitStatus ?? 'pending-ai'),
      spineColor,
      ink,
      accentGold,
      scores: orderedScores,
      isCustom: seed.isCustom,
    };
  });
}

/**
 * Cohesive minimalist gallery dimensions for Composer volumes on the 3D circular ring:
 *  - Height: uniform collector-edition height (27.4 cm – 28.6 cm)
 *  - Thickness: clearly driven by curated score count (2.6 cm – 6.2 cm)
 *  - Depth: harmonized (~20.2 cm) so the front 180° arc sweeps seamlessly!
 */
export function computeComposerBookSpec(composer: ComposerProfile): PhysicalBookSpec {
  const n = Math.max(1, composer.scores.length);
  const microT = hash01(composer.index + 31, 7) * 0.004;
  const thickness = Math.max(0.026, Math.min(0.062, 0.026 + Math.log2(n) * 0.0135 + microT));

  const height = Number((0.274 + hash01(composer.index + 11, 2) * 0.012).toFixed(4));
  const depth = Number((0.198 + hash01(composer.index + 17, 5) * 0.012).toFixed(4));
  const eraStyle = ERA_BG3_STYLES[composer.era] ?? ERA_BG3_STYLES[2];

  return {
    id: composer.id,
    height,
    thickness: Number(thickness.toFixed(4)),
    depth,
    boardThick: 0.0028,
    overhang: 0.0034,
    bindingKind: eraStyle.binding,
    edgeFinish: eraStyle.edgeFinish,
    raisedBands: eraStyle.raisedBands,
    bandHeight: eraStyle.raisedBands > 0 ? 0.0018 : 0,
    headbandPrimary: composer.spineColor,
    headbandSecondary: composer.accentGold,
    spineFlair: composer.era,
    coverStyle: 'portrait',
    zStagger: 0,
    microTilt: 0,
    wearAmount: composer.era <= 1 ? 0.34 : 0.18,
  };
}
