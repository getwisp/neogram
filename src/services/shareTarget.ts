import { Capacitor } from '@capacitor/core';
import type { SharedFile, ShareReceivedEvent } from '@capgo/capacitor-share-target';
import { useChatStore } from '../store/useChatStore';
import { lastSharedChat } from './shareTargetMemory';

/**
 * Reads one shared file as a File. On Android the plugin has copied it into the app's cache and
 * hands over that path (or, if copying failed, the original content:// URI). On iOS the Share
 * Extension has copied it into the App Group (ios/App/ShareExtension) and hands over a file:// URL.
 * convertFileSrc turns any of these into an address the web view can fetch.
 */
async function readSharedFile(shared: SharedFile): Promise<File | null> {
  try {
    const res = await fetch(Capacitor.convertFileSrc(shared.uri));
    // On iOS, Capacitor answers for video and audio files without an HTTP status, which reads as 0 here.
    // A file that is not there makes fetch throw instead
    if (!res.ok && res.status !== 0) return null;
    const blob = await res.blob();
    return new File([blob], shared.name || 'file', { type: shared.mimeType || blob.type });
  } catch {
    return null;
  }
}

async function receiveShare(event: ShareReceivedEvent) {
  const { setIncomingShare, showToast } = useChatStore.getState();
  const read = await Promise.all((event.files ?? []).map(readSharedFile));
  const files = read.filter((f): f is File => f !== null);
  if (files.length < read.length) showToast('Some shared files could not be read');
  // Only the text itself: a shared link's title is usually the page title, which the link preview
  // shows anyway
  const text = (event.texts ?? []).map((t) => t.trim()).filter(Boolean).join('\n');
  if (files.length === 0 && !text) return;
  // The chat the last share went to, if any: ShareTargetModal opens it straight away instead of
  // asking which chat, and falls back to asking when it is gone
  setIncomingShare({ files, text, preferredRoomId: lastSharedChat() ?? undefined });
}

/**
 * In the apps, receives what other apps share to Neogram through the system share sheet (on
 * Android the intent filters in AndroidManifest.xml, on iOS the Share Extension, whose share
 * arrives when Neogram next comes to the front) and puts it in the store as incomingShare, where
 * ShareTargetModal picks it up. A share that started the app is held by the plugin until this
 * listens. Does nothing in a browser. Returns the function that stops listening.
 */
export function listenForSharedContent(): () => void {
  if (!Capacitor.isNativePlatform()) return () => {};
  let stopped = false;
  let remove: (() => void) | undefined;
  // Loaded only in the apps, so the browser build does not carry the plugin
  void import('@capgo/capacitor-share-target').then(async ({ CapacitorShareTarget }) => {
    const handle = await CapacitorShareTarget.addListener('shareReceived', (event) => void receiveShare(event));
    if (stopped) void handle.remove();
    else remove = () => void handle.remove();
  });
  return () => {
    stopped = true;
    remove?.();
  };
}
