import Profile from './profile';

export default async function ProfilePage({
  searchParams
}: {
  searchParams: Promise<{ empty?: string; visitor?: string; member?: string }>;
}) {
  const { empty, visitor, member } = await searchParams;
  return (
    <Profile
      key={visitor === '1' ? 'visit' : member === 'guest' || member === 'friend' ? member : 'owner'}
      empty={empty}
      memberId={visitor === '1' ? 'owner' : undefined}
    />
  );
}
