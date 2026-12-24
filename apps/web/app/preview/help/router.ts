import { useRouter } from 'next/navigation';
import { practice } from './practice';

const local = {
  push(path: string) {
    history.pushState(null, '', path);
  },
  replace(path: string) {
    history.replaceState(null, '', path);
  }
};
export function usePracticeRouter() {
  const router = useRouter();
  return practice ? local : router;
}
