const dateTime = new Intl.DateTimeFormat('en-KE', {
  timeZone: 'Africa/Nairobi',
  dateStyle: 'medium',
  timeStyle: 'short',
});

export function formatEat(value: string | Date) {
  return dateTime.format(new Date(value)) + ' EAT';
}
