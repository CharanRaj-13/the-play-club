export function eventDeletionDisposition(event) {
  if (['PUBLISHED', 'REGISTRATION_OPEN', 'REGISTRATION_CLOSED'].includes(event.status)) return 'CANCEL_REQUIRED';

  const history = event._count.registrations + event._count.attendances + event._count.submissions > 0;
  if (event.status === 'DRAFT' && !history) return 'PERMANENT_DELETE';

  return 'ARCHIVE';
}
