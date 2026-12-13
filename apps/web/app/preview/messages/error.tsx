'use client';
import home from '../home/home-preview.module.css';
import members from '../members/members.module.css';
export default function ErrorNotice({ reset }: { reset(): void }) {
  return (
    <div className={home.pageContent + ' ' + members.empty} role="alert">
      <p>消息加载失败，请重试。</p>
      <button onClick={reset}>重试</button>
    </div>
  );
}
