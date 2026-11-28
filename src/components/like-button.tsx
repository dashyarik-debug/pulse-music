'use client';

import { Heart } from 'lucide-react';
import { motion } from 'framer-motion';
import { useLibrary } from '@/store/app';
import { useMounted } from '@/lib/hooks';
import type { Track } from '@/lib/types';

export function LikeButton({
  track,
  size = 18,
  className = '',
  likedClass = 'text-accent',
}: {
  track: Track;
  size?: number;
  className?: string;
  likedClass?: string;
}) {
  const mounted = useMounted();
  const liked = useLibrary((s) => !!s.likes[track.id]);
  const toggleLike = useLibrary((s) => s.toggleLike);
  const active = mounted && liked;

  return (
    <motion.button
      type="button"
      aria-label={active ? 'Убрать из понравившихся' : 'В понравившиеся'}
      aria-pressed={active}
      whileTap={{ scale: 1.35 }}
      transition={{ type: 'spring', stiffness: 600, damping: 18 }}
      onClick={(e) => {
        e.stopPropagation();
        toggleLike(track);
      }}
      className={`grid shrink-0 place-items-center rounded-full p-2 transition-colors ${
        active ? likedClass : 'text-white/40 hover:text-white/80'
      } ${className}`}
    >
      <Heart size={size} strokeWidth={2.2} fill={active ? 'currentColor' : 'none'} />
    </motion.button>
  );
}
