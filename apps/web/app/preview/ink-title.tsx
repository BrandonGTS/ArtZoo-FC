import s from './account/account-dialog.module.css';

export default function InkTitle({ title, accent }: { title: string; accent: string }) {
  return (
    <div lang="en" className={s.title} aria-hidden="true">
      {title}{' '}
      <em>
        {accent}
        <svg viewBox="0 0 140 13" preserveAspectRatio="none">
          <path d="M1 11C30 3 83-2 122 4l16 4-15-.5 4 1C78 5 46 9 7 12l5-1.8Z" />
        </svg>
      </em>
    </div>
  );
}
