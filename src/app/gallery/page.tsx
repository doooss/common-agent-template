import { notFound } from 'next/navigation';
import { Gallery } from '@/gallery/gallery';

// 개발 전용 — 프로덕션 빌드에서는 404
export default function GalleryPage() {
  if (process.env.NODE_ENV === 'production') notFound();
  return <Gallery />;
}
