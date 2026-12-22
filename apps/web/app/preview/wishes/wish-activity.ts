import { isMemberId } from '@artzoo/domain';

type Related = { id: string; title: string };
export function validRelated(value?: Related): value is Related {
  return (
    !!value &&
    typeof value.id === 'string' &&
    isMemberId(value.id) &&
    typeof value.title === 'string' &&
    !!value.title.trim()
  );
}
