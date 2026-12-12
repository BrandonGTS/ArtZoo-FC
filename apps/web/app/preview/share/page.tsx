import { redirect } from 'next/navigation';
import { previewOtherPages } from '../preview-pages';

export default function OtherPreviewPage() {
  redirect(previewOtherPages[0].href);
}
