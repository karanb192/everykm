import { shareUrl } from './boot';
import { copyText } from './files';
import { useStore } from './store';

/** Copies a link to the open map, or says why it cannot. Both share buttons use this. */
export async function copyShareLink(): Promise<void> {
  const { project, showToast } = useStore.getState();
  const link = shareUrl(project);
  if (link === null) {
    // A link leaves the avatar photo out. The file does not, so say so before it is sent on.
    const photo = project.settings.avatar ? ' The file includes your avatar photo.' : '';
    showToast(`This map is too big for a share link. Use Save JSON on the Export tab and send the file instead.${photo}`, 'error');
    return;
  }
  if (!(await copyText(link))) {
    showToast('Could not copy the link.', 'error');
    return;
  }
  const long = link.length > 8000 ? ` It is long (${Math.round(link.length / 1000)}k characters), so some chat apps may cut it short; Save JSON is safer for big maps.` : '';
  showToast(`Share link copied. The whole map is stored in the link.${long}`, 'success');
}
