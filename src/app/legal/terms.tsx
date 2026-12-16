import { LegalDocumentView, TERMS_OF_USE } from '@/features/legal';

export default function TermsScreen() {
  return <LegalDocumentView doc={TERMS_OF_USE} />;
}
