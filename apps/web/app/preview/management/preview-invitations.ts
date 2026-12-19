import { useEffect, useEffectEvent, useState, useSyncExternalStore } from 'react';
import type { MemberSettings } from './members';
import {
  createInviteDesk,
  initialInvites,
  type Applicant,
  type InviteResult,
  type JoinedMember
} from './desk';

const channelName = (token: string) => 'astra-preview-invite:' + token;
const invalid: InviteResult = { status: '无效' };

export async function applicantFor(
  token: string,
  phone: string,
  name: string,
  location: string[]
): Promise<Applicant> {
  // Compare duplicate numbers within this preview only. Never send the phone,
  // password or verification code to the issuing tab.
  const scope = token.split('.')[0];
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(scope + ':' + phone));
  const phoneKey = Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');
  return { phoneKey, name, location };
}

export function requestInvitation(token: string, applicant?: Applicant): Promise<InviteResult> {
  if (typeof BroadcastChannel === 'undefined' || !crypto.subtle) return Promise.resolve(invalid);
  return new Promise((resolve) => {
    const channel = new BroadcastChannel(channelName(token));
    const requestId = crypto.randomUUID();
    const timer = window.setTimeout(() => finish(invalid), 2500);
    function finish(result: InviteResult) {
      window.clearTimeout(timer);
      channel.close();
      resolve(result);
    }
    channel.onmessage = ({ data }) => {
      if (data?.replyTo === requestId) finish(data.result ?? invalid);
    };
    channel.postMessage({ requestId, applicant, deadline: Date.now() + 2500 });
  });
}

export function useInvitations(superAdmin: boolean, people: Pick<JoinedMember, 'name' | 'location'>[]) {
  const [desk] = useState(() => createInviteDesk(initialInvites(Date.now()), people));
  const invites = useSyncExternalStore(desk.subscribe, desk.snapshot, desk.snapshot);
  // The issuing tab stays authoritative even when the administrator changes views.
  const [issued, enable] = useState(superAdmin);
  if (superAdmin && !issued) enable(true);
  const tokens = invites.map((i) => i.token).join(',');
  useEffect(() => {
    if (!issued || typeof BroadcastChannel === 'undefined') return;
    const channels = tokens.split(',').map((token) => {
      const channel = new BroadcastChannel(channelName(token));
      channel.onmessage = ({ data }) => {
        if (typeof data?.requestId !== 'string' || !(data.deadline > Date.now())) return;
        const result = desk.request(token, Date.now(), data.applicant);
        channel.postMessage({ replyTo: data.requestId, result });
      };
      return channel;
    });
    return () => channels.forEach((channel) => channel.close());
  }, [desk, issued, tokens]);
  return { invites: superAdmin ? invites : [], add: desk.add, enrolled: superAdmin ? desk.members() : [] };
}

// A redeemed link can expire while the new member remains signed in. Route later
// adjustments by the new account id, independently of the shared invitation.
export function sendAdjustment(id: string, settings: MemberSettings) {
  const channel = new BroadcastChannel('astra-preview-member:' + id);
  channel.postMessage(settings);
  channel.close();
}

export function useEnrolledMember(apply: (id: string, value: MemberSettings) => void) {
  // A disabled account must receive changes even while a different profile is logged in.
  const [ids, remember] = useState<string[]>([]);
  const receive = useEffectEvent(apply);
  useEffect(() => {
    const channels = ids.map((id) => {
      const channel = new BroadcastChannel('astra-preview-member:' + id);
      channel.onmessage = ({ data }) => {
        if (
          !['NONE', 'ADMIN'].includes(data?.role) ||
          !['正式成员', '其他亲友'].includes(data.membership) ||
          typeof data.disabled !== 'boolean'
        )
          return;
        receive(id, { membership: data.membership, role: data.role, disabled: data.disabled });
      };
      return channel;
    });
    return () => channels.forEach((channel) => channel.close());
  }, [ids]);
  return (id: string) => remember((current) => (current.includes(id) ? current : [...current, id]));
}
