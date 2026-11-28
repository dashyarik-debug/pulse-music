import type { GenreDef } from './types';

export const GENRES: GenreDef[] = [
  { name: 'Pop', label: 'Поп-хиты', deezerId: 132, audiusGenre: 'Pop', gradient: 'from-pink-500 to-rose-600' },
  { name: 'Rap/Hip Hop', label: 'Рэп и Хип-хоп', deezerId: 116, audiusGenre: 'Hip-Hop/Rap', gradient: 'from-amber-500 to-orange-600' },
  { name: 'Rock', label: 'Рок', deezerId: 152, audiusGenre: 'Rock', gradient: 'from-red-600 to-stone-800' },
  { name: 'Dance', label: 'Танцевальная', deezerId: 113, audiusGenre: 'House', gradient: 'from-sky-500 to-indigo-600' },
  { name: 'Electro', label: 'Электроника', deezerId: 106, audiusGenre: 'Electronic', gradient: 'from-violet-500 to-fuchsia-600' },
  { name: 'Alternative', label: 'Альтернатива', deezerId: 85, audiusGenre: 'Alternative', gradient: 'from-emerald-500 to-teal-700' },
  { name: 'R&B', label: 'R&B и Соул', deezerId: 165, audiusGenre: 'R&B/Soul', gradient: 'from-teal-500 to-cyan-700' },
  { name: 'Jazz', label: 'Джаз', deezerId: 129, audiusGenre: 'Jazz', gradient: 'from-yellow-500 to-amber-700' },
  { name: 'Metal', label: 'Метал', deezerId: 464, audiusGenre: 'Metal', gradient: 'from-zinc-600 to-neutral-900' },
  { name: 'Classical', label: 'Классика', deezerId: 98, audiusGenre: 'Classical', gradient: 'from-stone-500 to-amber-900' },
  { name: 'Reggaeton', label: 'Реггетон', deezerId: 122, audiusGenre: 'Latin', gradient: 'from-lime-500 to-emerald-700' },
  { name: 'Folk', label: 'Инди и Фолк', deezerId: 466, audiusGenre: 'Folk', gradient: 'from-green-500 to-teal-700' },
];

export const POPULAR_QUERIES = [
  'Кино',
  'Баста',
  'Miyagi & Andy Panda',
  'Король и Шут',
  'The Weeknd',
  'Lana Del Rey',
  'Linkin Park',
  'Billie Eilish',
  'Rammstein',
  'Скриптонит',
  'Queen',
  'Eminem',
];

export const FEATURED_ARTIST_IDS = [
  { id: 'dz_4505880', name: 'Кино' },
  { id: 'dz_4237492', name: 'Король и Шут' },
  { id: 'dz_4170146', name: 'Баста' },
  { id: 'dz_57256202', name: 'Miyagi & Andy Panda' },
  { id: 'dz_5603958', name: 'Скриптонит' },
  { id: 'dz_4050205', name: 'The Weeknd' },
  { id: 'dz_1424821', name: 'Lana Del Rey' },
  { id: 'dz_92', name: 'Linkin Park' },
  { id: 'dz_9635624', name: 'Billie Eilish' },
  { id: 'dz_412', name: 'Queen' },
];
