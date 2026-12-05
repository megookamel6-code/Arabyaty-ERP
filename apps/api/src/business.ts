export function tripDistance(previous: number, next: number): number {
  if (!Number.isInteger(previous) || previous < 0 || !Number.isInteger(next) || next <= previous) {
    throw new RangeError('new odometer must be an integer greater than the previous reading');
  }
  return next - previous;
}

export function remainingOilKm(interval: number, current: number, lastOil: number): number {
  return Math.max(interval - (current - lastOil), 0);
}

export function assertCustodyAvailable(balance: number, amount: number): void {
  if (!Number.isFinite(amount) || amount <= 0 || balance < amount) {
    throw new RangeError('expense exceeds available custody');
  }
}
