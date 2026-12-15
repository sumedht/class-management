/** Amount in Indian words for receipts: 12500 → "Twelve thousand five hundred rupees only". */
const ONES = [
  '',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
  'eleven',
  'twelve',
  'thirteen',
  'fourteen',
  'fifteen',
  'sixteen',
  'seventeen',
  'eighteen',
  'nineteen',
];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
function words(n: number): string {
  if (n < 20) return ONES[n]!;
  if (n < 100) return `${TENS[Math.floor(n / 10)]}${n % 10 ? '-' + ONES[n % 10] : ''}`;
  if (n < 1000) return `${ONES[Math.floor(n / 100)]} hundred${n % 100 ? ' ' + words(n % 100) : ''}`;
  if (n < 100000)
    return `${words(Math.floor(n / 1000))} thousand${n % 1000 ? ' ' + words(n % 1000) : ''}`;
  return `${words(Math.floor(n / 100000))} lakh${n % 100000 ? ' ' + words(n % 100000) : ''}`;
}
export const inWords = (n: number) => {
  const w = words(n);
  return w.charAt(0).toUpperCase() + w.slice(1) + ' rupees only';
};
