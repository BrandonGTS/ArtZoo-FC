const local = globalThis;
export function installTestSender(sender) {
  const previous = local.astraTestSender;
  local.astraTestSender = sender;
  return () => {
    if (local.astraTestSender === sender) local.astraTestSender = previous;
  };
}
