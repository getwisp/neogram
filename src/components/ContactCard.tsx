import { Building2, Copy, Download, Mail, Phone, UserRound } from 'lucide-react';
import { triggerBlobDownload } from '../hooks/useMatrixMedia';
import { useChatStore } from '../store/useChatStore';
import type { MessageContact, MessageMedia, RoomId } from '../types/matrix';
import { buildVCardString } from '../utils/richEmbeds';
import { Avatar } from './Avatar';

interface ContactCardProps {
  contact: MessageContact;
  roomId: RoomId;
  media?: MessageMedia;
}

function hashColor(seed: string): number {
  let h = 0;
  for (let i = 0; i < seed.length; i++) {
    h = (h * 31 + seed.charCodeAt(i)) | 0;
  }
  return Math.abs(h) % 7;
}

export function ContactCard({ contact, roomId, media }: ContactCardProps) {
  const users = useChatStore((s) => s.users);
  const openUserProfile = useChatStore((s) => s.openUserProfile);
  const resolveMediaUrl = useChatStore((s) => s.resolveMediaUrl);
  const showToast = useChatStore((s) => s.showToast);

  const knownUser = contact.userId ? users[contact.userId] : undefined;
  const colorIndex = knownUser?.avatarColor ?? hashColor(contact.displayName);
  const avatarMxcUrl = contact.avatarMxcUrl ?? knownUser?.avatarMxcUrl;

  const copyField = (label: string, value: string) => {
    void navigator.clipboard?.writeText(value);
    showToast(`Copied ${label}`);
  };

  const handleDownloadVCard = async () => {
    const safeSlug =
      contact.displayName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'contact';

    if (media && !contact.vcard && (media.mxcUrl || media.encryptedFile || media.previewUrl)) {
      const dlUrl = await resolveMediaUrl({
        previewUrl: media.previewUrl,
        mxcUrl: media.mxcUrl,
        encryptedFile: media.encryptedFile,
        mimeType: media.mimeType,
      }).catch(() => null);
      if (dlUrl) {
        triggerBlobDownload(dlUrl, media.name || `${safeSlug}.vcf`);
        showToast(`Saved ${media.name || `${safeSlug}.vcf`}`);
        return;
      }
    }

    const vcardText = contact.vcard ?? buildVCardString(contact);
    const blob = new Blob([vcardText], { type: 'text/vcard;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    triggerBlobDownload(url, `${safeSlug}.vcf`);
    window.setTimeout(() => URL.revokeObjectURL(url), 4000);
    showToast(`Saved ${safeSlug}.vcf`);
  };

  return (
    <div className="contact-card" onClick={(e) => e.stopPropagation()}>
      <div className="contact-card-head">
        <Avatar
          name={contact.displayName}
          colorIndex={colorIndex}
          size={44}
          avatarMxcUrl={avatarMxcUrl}
        />
        <div className="contact-card-title-wrap">
          <div className="contact-card-name">{contact.displayName}</div>
          {contact.organization && (
            <div className="contact-card-org">
              <Building2 size={12} /> {contact.organization}
            </div>
          )}
        </div>
      </div>

      <div className="contact-card-fields">
        {contact.phone && (
          <button
            type="button"
            className="contact-field-row"
            onClick={() => copyField('phone number', contact.phone!)}
            title="Copy phone number"
          >
            <Phone size={13} />
            <span className="contact-field-val">{contact.phone}</span>
            <Copy size={12} className="contact-field-copy" />
          </button>
        )}
        {contact.userId && (
          <button
            type="button"
            className="contact-field-row"
            onClick={() => copyField('Matrix ID', contact.userId!)}
            title="Copy Matrix ID"
          >
            <UserRound size={13} />
            <span className="contact-field-val">{contact.userId}</span>
            <Copy size={12} className="contact-field-copy" />
          </button>
        )}
        {contact.email && (
          <button
            type="button"
            className="contact-field-row"
            onClick={() => copyField('email', contact.email!)}
            title="Copy email"
          >
            <Mail size={13} />
            <span className="contact-field-val">{contact.email}</span>
            <Copy size={12} className="contact-field-copy" />
          </button>
        )}
        {contact.note && <div className="contact-card-note">{contact.note}</div>}
      </div>

      <div className="contact-card-actions">
        {contact.userId && (
          <button
            type="button"
            className="contact-card-btn primary"
            onClick={() => openUserProfile(contact.userId!, roomId)}
          >
            <UserRound size={13} /> View Profile
          </button>
        )}
        <button
          type="button"
          className="contact-card-btn"
          onClick={() => void handleDownloadVCard()}
        >
          <Download size={13} /> Save .vcf
        </button>
      </div>
    </div>
  );
}
