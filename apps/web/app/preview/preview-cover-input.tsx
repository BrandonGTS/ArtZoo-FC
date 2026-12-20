import type { ChangeEvent } from 'react';
import styles from './activities/create-activity-dialog.module.css';
export async function readPreviewImage(file: File) {
  if (!file.type.startsWith('image/')) throw new Error('invalid image');
  const data = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
  const image = new window.Image();
  image.src = data;
  await image.decode();
  return data;
}
export function PreviewCoverInput({
  label,
  disabled,
  errorId,
  onChange
}: {
  label: string;
  disabled?: boolean;
  errorId?: string;
  onChange: (event: ChangeEvent<HTMLInputElement>) => void;
}) {
  return (
    <label className={styles.coverUpload}>
      <input
        type="file"
        disabled={disabled}
        accept="image/*"
        aria-label={label}
        aria-invalid={errorId ? true : undefined}
        aria-describedby={errorId}
        onChange={onChange}
      />{' '}
      <span className={styles.coverAction}>
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M13 20H3V4h18v9M3 16l5-5 5 5 3-3M19 16v6m-3-3h6" />
          <circle cx="16" cy="8" r="2" />
        </svg>
        {label}
      </span>
    </label>
  );
}
