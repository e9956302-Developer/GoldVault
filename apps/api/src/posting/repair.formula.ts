import { dSub } from './dec';

/**
 * Repair delivery (spec 9.7): unpaid charges post to the customer's cash
 * balance: dAmount = FinalCharges - Paid. The delivery weight difference
 * (delivery - intake) is shown on the delivery screen.
 */
export function repairDeltas(finalCharges: string, paidAmount: string, intakeWeight: string, deliveryWeight: string) {
  return {
    dAmount: dSub(finalCharges, paidAmount, 2),
    weightDifference: dSub(deliveryWeight, intakeWeight, 3),
  };
}
