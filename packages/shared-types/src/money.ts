/** Currency of every amount in Bhavbol. */
export const CURRENCY = 'INR';

/**
 * An amount of money in paise (1 rupee = 100 paise), always an integer.
 * Every price, fee and payment is stored and sent in paise to avoid floating-point errors and to
 * match Razorpay, which also works in paise.
 */
export type AmountPaise = number;
