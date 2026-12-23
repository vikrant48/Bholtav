import { describe, expect, it } from 'vitest';
import { containsContactDetails, findContactDetails } from './contact-details.js';

describe('findContactDetails: phone numbers', () => {
  it.each([
    ['plain', '9876543210'],
    ['with +91 and spaces', '+91 98765 43210'],
    ['with trunk 0 and a dash', '098765-43210'],
    ['with 0091', '0091 98765 43210'],
    ['with +91 and dashes, in a sentence', '+91-98765-43210 pe call karo'],
    ['split by dots', 'call me 98.76.54.32.10'],
    ['in brackets', '(987) 654-3210'],
    ['in mixed brackets', '[98765] {43210}'],
    ['digit by digit', '9 8 7 6 5 4 3 2 1 0'],
    ['with commas', '9,8,7,6,5,4,3,2,1,0'],
    ['with a slash and colon', 'mob: 9876/543:210.'],
    ['between letters', '9a8b7c6d5e4f3g2h1j0'],
    ['with look-alike letters', '98765432i0'],
    ['with o for zero', '9876543 2o1'],
    ['inside words', 'call9876543210now'],
    ['after a year', 'Bought in 2022, call 98765 43210'],
    ['after a price', 'Rs 500 kam karo, number 9876543210'],
    ['with a zero-width space', '98765\u200b43210'],
    ['in fullwidth digits', '９８７６５４３２１０'],
    ['as keycap emoji', '9️⃣8️⃣7️⃣6️⃣5️⃣4️⃣3️⃣2️⃣1️⃣0️⃣'],
    ['in Devanagari digits', 'मेरा नंबर ९८७६५४३२१० है'],
    ['in Devanagari digits with spaces', '९८७६५ ४३२१०'],
    ['in Gujarati digits', '૯૮૭૬૫૪૩૨૧૦'],
    ['as English words', 'nine eight seven six five four three two one zero'],
    ['as mixed words and digits', 'nine 8 seven 6 five 4 three 2 one 0'],
    ['as words with dashes', 'Nine-Eight-Seven-Six-Five-Four-Three-Two-One-Zero'],
    ['with double and triple', 'double nine eight seven six five four triple three'],
    ['as tens', 'ninety eight seventy six fifty four thirty two ten'],
    ['as Hindi words', 'मेरा नंबर नौ आठ सात छह पांच चार तीन दो एक शून्य है'],
    ['as Hindi words with चन्द्रबिन्दु', 'नौ आठ सात छः पाँच चार तीन दो एक शून्य'],
    ['as Hinglish words', 'mera number nau aath saat chhe paanch char teen do ek shunya'],
    ['as Hinglish and digits', 'nau 8 saat 6 paanch 4 teen 2 ek 0'],
    ['two groups not round', '98765 43200'],
    ['a long account number', 'account 123456789012'],
    ['a landline written together', '02026123456'],
    ['in a WhatsApp link', 'https://wa.me/919876543210'],
  ])('finds a phone number %s', (_name, text) => {
    expect(findContactDetails(text)).toContain('phone');
  });

  it.each([
    ['a price with ₹', 'Final price ₹12,500'],
    ['a price with Rs', 'Rs. 45000 last price'],
    ['a price in lakh', '2.5 lakh negotiable'],
    ['a price with /-', '15000/- only'],
    ['a plain price', 'Price is 12500, final'],
    ['a price question', 'Can you do 9500?'],
    ['a counter in words', 'I can pay nine thousand five hundred'],
    ['comma-grouped amounts', 'I can pay 95,000 or 96,000'],
    ['a list of round amounts', '65000 70000 75000'],
    ['Indian grouping', '1,20,000 rupees'],
    ['a model year', '2022 model, 128 GB, 6GB RAM'],
    ['two years', 'Model 2022, bought 2023'],
    ['specs', '5000 mAh battery, 6.5 inch screen, 48 MP camera'],
    ['a phone spec line', 'iPhone 13, 128GB, battery health 89%'],
    ['vehicle details', '45,000 km driven, 2 owners, 2019'],
    ['vehicle in Hinglish', '7 seater, 2 lakh km, 5 saal purani'],
    ['a time and a date', 'Meet at 5:30 pm on 12/05/2025'],
    ['a date and a time together', 'Kal 28/06/2026 10:30 baje milte hain'],
    ['business hours', 'Available from 10 am to 6 pm'],
    ['a pincode', 'Pincode 411001, near sector 62'],
    ['an address number', 'Flat 302, building 9, 2nd floor'],
    ['counting words', 'ek do din me de dunga, 15000 final'],
    ['Hindi with a price and a year', 'कीमत ₹12,500 है, 2021 में खरीदा था'],
    ['Hindi amount words', 'बारह हज़ार में दे दूँगा'],
    ['Hindi digits as a price', '₹१२,५००'],
    ['a question', 'Is it still available? Can I see it tomorrow?'],
    ['words that contain number words', 'phone done, someone said it is gone'],
    ['empty text', ''],
    ['only spaces', '   '],
  ])('does not flag %s', (_name, text) => {
    expect(findContactDetails(text)).not.toContain('phone');
  });
});

describe('findContactDetails: UPI IDs and email addresses', () => {
  it.each([
    ['a UPI ID', 'pay to rahul@okicici', 'upi'],
    ['a UPI ID with masked digits', 'send to 98xxxx@ybl', 'upi'],
    ['a UPI ID in capitals', 'RAHUL@PAYTM', 'upi'],
    ['a UPI ID with dots', 'rahul.sharma@oksbi', 'upi'],
    ['an unknown UPI handle written together', 'shop.name@newbank', 'upi'],
    ['a UPI ID with "at"', 'rahul at ybl', 'upi'],
    ['a UPI ID with "(at)"', 'rahul (at) okaxis', 'upi'],
    ['a UPI ID with "[at]"', 'rahul[at]newbank', 'upi'],
    ['a UPI ID with "at the rate"', 'rahul at the rate okhdfcbank', 'upi'],
    ['a UPI ID with a spaced @', 'rahul @ ybl', 'upi'],
    ['a bank handle after a numbered ID', 'pay rahul123 at sbi', 'upi'],
    ['a UPI ID in Hinglish', 'mera upi rahul@ybl hai, wahan bhej do', 'upi'],
    ['an email', 'mail me a.b@gmail.com', 'email'],
    ['an email without a TLD', 'rahul@gmail', 'email'],
    ['an email with "at" and "dot"', 'rahul.sharma at gmail dot com', 'email'],
    ['an email with "(at)" and "(dot)"', 'rahul (at) yahoo (dot) co (dot) in', 'email'],
    ['an email with brackets', 'rahul [at] gmail [dot] com', 'email'],
    ['an email with "at the rate"', 'rahul at the rate gmail.com', 'email'],
    ['an email with a spaced @', 'rahul @ outlook.com', 'email'],
    ['an email with "at" and a mail provider', 'sharma99 at gmail', 'email'],
    ['an email on a custom domain', 'contact@shop.in', 'email'],
    ['a UPI ID after a rejected match', 'meet at rahul at ybl', 'upi'],
  ])('finds %s', (_name, text, kind) => {
    expect(findContactDetails(text)).toContain(kind);
  });

  it.each([
    ['a meeting place', 'Meet me at the station at 5'],
    ['a workplace', 'I work at icici bank'],
    ['a payment app mention', 'I will pay at paytm counter'],
    ['a rate', 'Available at the rate of rs 500 per kg'],
    ['a social handle', 'Follow @bholtav for updates'],
    ['a time with @', 'see you @ 5pm'],
    ['a Hindi sentence', 'मैं स्टेशन पर मिलूंगा'],
    ['an email-like word without a handle', 'gmail.com par mat bhejo'],
  ])('does not flag %s', (_name, text) => {
    expect(findContactDetails(text)).toEqual([]);
  });
});

describe('findContactDetails: result', () => {
  it('lists each kind once, in the order phone, upi, email', () => {
    expect(
      findContactDetails('a@gmail.com or rahul@ybl or 9876543210 or 9876543211 or b@yahoo.com'),
    ).toEqual(['phone', 'upi', 'email']);
  });

  it('finds a UPI ID made of a phone number as both', () => {
    expect(findContactDetails('upi: 9876543210@ybl')).toEqual(['phone', 'upi']);
  });

  it('handles long text quickly', () => {
    const text = 'Is this still available? 12,500 final. '.repeat(50);
    const started = Date.now();
    expect(findContactDetails(text)).toEqual([]);
    expect(Date.now() - started).toBeLessThan(500);
  });

  it('containsContactDetails is true exactly when something is found', () => {
    expect(containsContactDetails('call 98765 43210')).toBe(true);
    expect(containsContactDetails('price 12500')).toBe(false);
  });
});
