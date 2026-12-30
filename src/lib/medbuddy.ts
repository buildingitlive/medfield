export interface MedBuddyInfo {
  salt: string;
  other_companies: string[];
  usage: string;
  dosage: string;
  side_effects: string;
  alternatives: string[];
}

/**
 * Asks the server for AI-generated information about a catalogue medicine.
 * The AI key stays on the server, so this needs `vercel dev` when run locally.
 */
export async function fetchMedBuddyInfo(productId: string): Promise<MedBuddyInfo> {
  const response = await fetch(`/api/medbuddy?id=${encodeURIComponent(productId)}`);
  const body = await response.json().catch(() => null);
  if (!response.ok || !body) {
    throw new Error(body?.error || 'MedBuddy is not available right now');
  }
  return body;
}
