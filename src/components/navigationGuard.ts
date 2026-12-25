/**
 * The page never leaves the app: a navigation to another address is cancelled
 * before anything is asked of the network. `lib.rs` refuses it as well
 * (security/navigation.rs), but WebView2 has sent the request by then and
 * only does not show the answer.
 *
 * Without the Navigation API (older WebKitGTK) the refusal in Rust is what
 * stops it, there before the request.
 */
export function refuseOtherPages(target: Window): () => void {
  const navigation = (target as { navigation?: Navigation }).navigation;
  const onNavigate = (event: NavigateEvent) => {
    const { protocol, host } = new URL(event.destination.url);
    if (protocol !== target.location.protocol || host !== target.location.host) {
      event.preventDefault();
    }
  };
  navigation?.addEventListener('navigate', onNavigate);
  return () => {
    navigation?.removeEventListener('navigate', onNavigate);
  };
}
