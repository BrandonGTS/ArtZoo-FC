import type { Metadata } from 'next';
import AlbumPreviewContent from './album-preview-content';

export const metadata: Metadata = { title: 'ArtZoo-D-Astra 相册预览' };

export default async function AlbumPreviewPage({
  searchParams
}: {
  searchParams: Promise<{ album?: string }>;
}) {
  return <AlbumPreviewContent initialAlbum={(await searchParams).album} />;
}
