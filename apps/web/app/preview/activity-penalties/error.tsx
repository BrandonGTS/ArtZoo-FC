'use client';

import home from '../home/home-preview.module.css';
import members from '../members/members.module.css';

export default function PenaltyError({ reset }: { reset(): void }) {
  return (
    <div className={home.pageContent + ' ' + members.empty} role="alert">
      <p>处罚记录加载失败，请重试。</p>
      <button type="button" onClick={reset}>
        重试
      </button>
    </div>
  );
}
