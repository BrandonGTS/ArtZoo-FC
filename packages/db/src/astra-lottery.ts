// Always take eligibilityKey before this lock. A worker never takes account
// locks after either one. Readers see entries, the drawing and moderation together.
export const lotteryCatalog = 'lottery-catalog';
