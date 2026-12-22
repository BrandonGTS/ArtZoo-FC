'use client';

import dynamic from 'next/dynamic';
import PreviewImage from '../preview-image';
import {
  Suspense,
  createContext,
  useContext,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type RefObject
} from 'react';
import PaperModal from '../../../components/ui/paper-modal';
import { usePreviewAccount } from '../profile/preview-account';
import { usePreviewIdentity } from '../profile/preview-identity';
import { profileDialog } from '../profile/profile-dialog';
import styles from '../daily/daily-preview.module.css';

const Profile = dynamic(() => import('../profile/profile'));
type Trigger = RefObject<HTMLButtonElement | null>;
type Visit = { id: string; token: string; trigger: Trigger };
const Profiles = createContext<{ displayed?: string; visit(id: string, trigger: Trigger): void } | null>(
  null
);

function subscribe(back: () => void) {
  window.addEventListener('popstate', back);
  return () => window.removeEventListener('popstate', back);
}

// Keep the original path, open notice, editor and scroll position beneath the profile.
// Nested visits get separate entries, so Back never closes the underlying notice.
function visits(): string[] {
  return window.history.state?.astraAuthors ?? [];
}

// The source post can be deleted from the profile. Keep the dialog with the feed.
export function AuthorProfiles({ displayed, children }: { displayed?: string; children: ReactNode }) {
  const { logged } = usePreviewAccount();
  const { hintLogin } = usePreviewIdentity();
  const [current, show] = useState<Visit>();
  const open = useSyncExternalStore(
    subscribe,
    () => !!current && visits().includes(current.token),
    () => false
  );

  function visit(id: string, trigger: Trigger) {
    function enter() {
      const token = crypto.randomUUID();
      window.history.pushState({ astraAuthors: [...visits(), token] }, '', window.location.href);
      show({ id, token, trigger });
    }
    if (logged) enter();
    else hintLogin('查看主页');
  }

  return (
    <Profiles.Provider value={{ displayed, visit }}>
      {children}
      {current && logged && (
        <PaperModal
          {...profileDialog}
          key={current.token}
          title="个人主页"
          width={1120}
          open={open}
          destroyOnHidden
          footer={null}
          focusable={{ focusTriggerAfterClose: false }}
          afterClose={() => current.trigger.current?.focus({ preventScroll: true })}
          onCancel={() => {
            if (visits().at(-1) === current.token) window.history.back();
          }}
        >
          <div data-pause-page-wheel="" className={styles.visit}>
            <Suspense fallback={null}>
              <Profile memberId={current.id} embedded />
            </Suspense>
          </div>
        </PaperModal>
      )}
    </Profiles.Provider>
  );
}

export default function AuthorAvatar({ id, src, name }: { id?: string; src?: string; name: string }) {
  const { logged, person } = usePreviewAccount();
  const { displayed } = useContext(Profiles)!;
  const member = logged && id ? { id, name: id === person.id ? person.name : name } : undefined;
  const image = src && <PreviewImage avatarSize={44} src={src} alt="" />;
  if (!member || member.id === displayed)
    return (
      <span className={styles.avatar} aria-hidden="true">
        {image}
      </span>
    );
  return (
    <MemberProfileButton member={member} className={styles.avatar}>
      {image}
    </MemberProfileButton>
  );
}

export function MemberProfileButton({
  member,
  className,
  children
}: {
  member: { id: string; name: string };
  className?: string;
  children: ReactNode;
}) {
  const { visit } = useContext(Profiles)!;
  const { logged } = usePreviewIdentity();
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <button
      ref={trigger}
      className={className}
      type="button"
      aria-haspopup={logged ? 'dialog' : undefined}
      aria-label={member.name + '的个人主页'}
      onClick={() => visit(member.id, trigger)}
    >
      {children}
    </button>
  );
}
