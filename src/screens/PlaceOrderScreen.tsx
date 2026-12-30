import React, { useState, useRef } from 'react';
import {
  ArrowLeft,
  UploadCloud,
  Plus,
  X,
  Loader2,
  FileText,
  Pill,
  MapPin,
  CheckCircle2,
  Send,
  ChevronRight,
  StickyNote,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useAddresses } from '../hooks/useAddresses';
import { useOrders } from '../hooks/useOrders';
import { usePrescriptions } from '../hooks/usePrescriptions';
import { supabase } from '../lib/supabase';
import { SEO } from '../components/SEO';
import { isValidPincode, normalizePhone } from '../lib/contact';

interface PlaceOrderScreenProps {
  onNavigate: (route: string) => void;
  /** Pre-selected medicines when reordering from a prescription */
  reorderData?: {
    prescriptionId: string | null;
    medicines: { name: string; quantity: number }[];
  } | null;
}

type Step = 1 | 2 | 3;

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const FILE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'application/pdf'];

interface MedicineRow {
  id: string;
  name: string;
  quantity: number | '';
}

export const PlaceOrderScreen: React.FC<PlaceOrderScreenProps> = ({
  onNavigate,
  reorderData,
}) => {
  const { user, profile } = useAuth();
  const { defaultAddress, addresses, addAddress } = useAddresses();
  const { placeOrderRequest } = useOrders();
  const { createPrescription } = usePrescriptions();

  // If reordering, skip directly to step 3
  const initialStep: Step = reorderData ? 3 : 1;
  const [currentStep, setCurrentStep] = useState<Step>(initialStep);

  // Step 1: Prescription upload
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [uploadedUrl, setUploadedUrl] = useState<string | null>(null);
  // Files already uploaded, so going back a step or retrying never uploads twice
  const uploadedPaths = useRef(new Map<File, string>());
  const savedPrescriptionId = useRef<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Step 2: Medicine list
  const [patientName, setPatientName] = useState('');
  const [medicines, setMedicines] = useState<MedicineRow[]>(
    reorderData?.medicines.map((m, i) => ({
      id: `reorder-${i}`,
      name: m.name,
      quantity: m.quantity,
    })) || [{ id: '1', name: '', quantity: 1 }]
  );
  const [orderNotes, setOrderNotes] = useState('');

  // Step 3: Address
  const [chosenAddressId, setSelectedAddressId] = useState<string | null>(null);
  // Addresses load after this screen opens, so fall back to the default one
  const selectedAddressId = chosenAddressId ?? defaultAddress?.id ?? null;

  // General
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [agreedToTerms, setAgreedToTerms] = useState(false);

  // Inline Address Form
  const [isAddingAddress, setIsAddingAddress] = useState(false);
  // Null until edited: the profile can finish loading after this screen opens
  const [editedName, setNewName] = useState<string | null>(null);
  const newName = editedName ?? profile?.name ?? '';
  const [newStreet, setNewStreet] = useState('');
  const [newCity, setNewCity] = useState('');
  const [newState, setNewState] = useState('');
  const [newZip, setNewZip] = useState('');
  const [editedPhone, setNewPhone] = useState<string | null>(null);
  const newPhone = editedPhone ?? profile?.phone ?? '';
  const [savingAddress, setSavingAddress] = useState(false);

  const handleSaveAddress = async (e: React.FormEvent) => {
    e.preventDefault();
    const phone = normalizePhone(newPhone);
    if (![newName, newStreet, newCity, newState].every((value) => value.trim())) {
      setErrorMsg('Please fill in all address fields.');
      return;
    }
    if (!isValidPincode(newZip)) {
      setErrorMsg('Please enter a valid 6-digit PIN code.');
      return;
    }
    if (!phone) {
      setErrorMsg('Please enter a valid 10-digit mobile number for the delivery.');
      return;
    }
    setSavingAddress(true);
    setErrorMsg(null);
    const { error, data } = await addAddress({
      label: 'Home',
      recipient_name: newName.trim(),
      phone,
      street: newStreet.trim(),
      city: newCity.trim(),
      state: newState.trim(),
      zip: newZip.replace(/\s/g, ''),
      is_default: addresses.length === 0,
    });
    setSavingAddress(false);
    if (error) {
      setErrorMsg(error);
    } else {
      setIsAddingAddress(false);
      if (data?.id) {
        setSelectedAddressId(data.id);
      }
      setNewStreet('');
      setNewCity('');
      setNewState('');
      setNewZip('');
    }
  };

  const steps = [
    { num: 1, label: 'Prescription', icon: FileText },
    { num: 2, label: 'Medicines', icon: Pill },
    { num: 3, label: 'Address', icon: MapPin },
  ];

  // ─── File handling ─────────────────────────────
  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      const newFiles = Array.from(e.target.files);
      const validFiles = newFiles.filter(f => FILE_TYPES.includes(f.type) && f.size <= MAX_FILE_BYTES);

      if (validFiles.length < newFiles.length) {
        setErrorMsg('Some files were skipped. Please use photos (JPG, PNG, WebP, HEIC) or PDFs up to 10 MB.');
      } else {
        setErrorMsg(null);
      }

      setSelectedFiles(prev => {
        const combined = [...prev, ...validFiles];
        if (combined.length > 3) {
          setErrorMsg("You can only upload up to 3 files maximum.");
          return combined.slice(0, 3);
        }
        return combined;
      });
    }
    // reset input so the same file can be selected again if needed
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  /** Uploads the chosen files. Returns null if any of them could not be saved. */
  const uploadPrescription = async (): Promise<string | null> => {
    if (!user) return null;

    const urls: string[] = [];
    for (const file of selectedFiles) {
      const done = uploadedPaths.current.get(file);
      if (done) {
        urls.push(done);
        continue;
      }

      const fileExt = file.name.split('.').pop();
      const fileName = `${crypto.randomUUID()}.${fileExt}`;
      const filePath = `${user.id}/${fileName}`;

      const { error } = await supabase.storage
        .from('prescriptions')
        .upload(filePath, file);

      if (error) {
        setErrorMsg(`Could not upload ${file.name}: ${error.message}. Please try again.`);
        return null;
      }
      uploadedPaths.current.set(file, filePath);
      urls.push(filePath);
    }

    return urls.join(',');
  };

  // ─── Medicine row management ───────────────────
  const addMedicineRow = () => {
    setMedicines((prev) => [
      ...prev,
      { id: Date.now().toString(), name: '', quantity: 1 },
    ]);
  };

  const removeMedicineRow = (id: string) => {
    if (medicines.length <= 1) return;
    setMedicines((prev) => prev.filter((m) => m.id !== id));
  };

  const updateMedicine = (id: string, field: 'name' | 'quantity', value: string | number) => {
    setMedicines((prev) =>
      prev.map((m) => (m.id === id ? { ...m, [field]: value } : m))
    );
  };

  // ─── Step navigation ───────────────────────────
  const goToStep2 = async () => {
    setErrorMsg(null);
    if (selectedFiles.length > 0) {
      setIsSubmitting(true);
      const url = await uploadPrescription();
      setIsSubmitting(false);
      if (!url) return; // stay here so the customer can retry
      setUploadedUrl(url);
    } else {
      setUploadedUrl(null);
    }
    setCurrentStep(2);
  };

  const goToStep3 = () => {
    // Validate at least one medicine has a name
    const validMeds = medicines.filter((m) => m.name.trim() !== '');
    if (validMeds.length === 0 && !uploadedUrl) {
      setErrorMsg('Please add at least one medicine or upload a prescription.');
      return;
    }
    setErrorMsg(null);
    setCurrentStep(3);
  };

  // ─── Final submission ──────────────────────────
  const handlePlaceOrder = async () => {
    const selectedAddress = addresses.find((a) => a.id === selectedAddressId) || defaultAddress;
    if (!selectedAddress) {
      setErrorMsg('Please select a delivery address.');
      return;
    }

    setIsSubmitting(true);
    setErrorMsg(null);

    // Build medicine text
    const validMeds = reorderData?.medicines || medicines.filter((m) => m.name.trim() !== '');
    const medicineText = validMeds
      .map((m) => `${m.name} × ${Number(m.quantity) || 1}`)
      .join('\n');

    // Save prescription to history
    let prescriptionId = reorderData?.prescriptionId || savedPrescriptionId.current;
    if (!prescriptionId && (validMeds.length > 0 || uploadedUrl)) {
      const { prescriptionId: newRxId } = await createPrescription({
        patientName: patientName || 'Self',
        prescriptionUrl: uploadedUrl,
        notes: orderNotes || null,
        medicines: validMeds.map((m) => ({ name: m.name, quantity: Number(m.quantity) || 1 })),
      });
      prescriptionId = newRxId;
      savedPrescriptionId.current = newRxId;
    }

    const { error, orderId } = await placeOrderRequest({
      address: selectedAddress,
      prescriptionId,
      prescriptionUrl: uploadedUrl,
      medicineText: medicineText || null,
      notes: orderNotes || null,
    });

    setIsSubmitting(false);

    if (error) {
      setErrorMsg(error);
    } else {
      onNavigate(`/order-success/${orderId}`);
    }
  };

  // ─── Render ────────────────────────────────────
  return (
    <>
      <SEO 
        title="Upload Prescription & Order Medicines"
        description="Upload your prescription and request medicines for fast delivery. MedField makes ordering medicines simple and secure."
        keywords="upload prescription, order medicine online, prescription upload, MedField order"
      />
    <main className="min-h-screen pb-44 max-w-2xl mx-auto px-4 sm:px-6 lg:px-8 pt-4">
      {/* Top Bar */}
      <div className="flex items-center gap-4 mb-6">
        <button
          onClick={() => {
            if (currentStep > 1 && !reorderData) {
              setCurrentStep((s) => (s - 1) as Step);
            } else {
              onNavigate('BACK');
            }
          }}
          className="min-h-[44px] min-w-[44px] flex items-center justify-center text-on-surface hover:bg-surface-container rounded-full"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>
        <h1 className="font-heading text-2xl font-bold text-primary dark:text-emerald-400">
          {reorderData ? 'Reorder' : 'Place Order'}
        </h1>
      </div>

      {/* Step Indicator */}
      {!reorderData && (
        <div className="grid grid-cols-3 gap-2 mb-8 text-center">
          {steps.map((step) => {
            const isActive = currentStep === step.num;
            const isCompleted = currentStep > step.num;
            const StepIcon = step.icon;
            return (
              <div key={step.num} className="flex flex-col items-center">
                <div
                  className={`w-10 h-10 rounded-full flex items-center justify-center mb-1.5 shadow-sm transition-all ${
                    isActive
                      ? 'bg-primary text-on-primary scale-110'
                      : isCompleted
                      ? 'bg-primary/20 text-primary'
                      : 'bg-surface-container-high dark:bg-zinc-800 text-on-surface-variant'
                  }`}
                >
                  {isCompleted ? (
                    <CheckCircle2 className="w-5 h-5" />
                  ) : (
                    <StepIcon className="w-5 h-5" />
                  )}
                </div>
                <span
                  className={`text-[11px] font-semibold ${
                    isActive ? 'text-primary font-bold' : 'text-on-surface-variant'
                  }`}
                >
                  {step.label}
                </span>
              </div>
            );
          })}
        </div>
      )}

      {errorMsg && (
        <div className="w-full mb-4 p-3 rounded-md bg-error-container/30 border border-error/20 text-xs text-error font-semibold text-center">
          {errorMsg}
        </div>
      )}

      {/* ═══════════════════════════════════════════ */}
      {/* STEP 1: Upload Prescription                */}
      {/* ═══════════════════════════════════════════ */}
      {currentStep === 1 && (
        <div className="space-y-6 animate-in fade-in">
          <div className="text-center sm:text-left">
            <h2 className="font-heading text-xl font-bold text-on-surface dark:text-zinc-100 mb-1">
              Upload your prescription
            </h2>
            <p className="text-xs text-on-surface-variant">
              Upload a clear image of your prescription, or skip to list medicines manually.
            </p>
          </div>

          {/* Upload Box */}
          <div className="border-2 border-dashed border-outline-variant dark:border-zinc-700 rounded-2xl p-8 text-center bg-surface-container-lowest dark:bg-zinc-900 relative">
            <input
              ref={fileInputRef}
              type="file"
              onChange={handleFileChange}
              accept="image/*,.pdf"
              multiple
              className="absolute inset-0 opacity-0 cursor-pointer z-10"
            />
            <div className="w-14 h-14 rounded-full bg-primary text-on-primary flex items-center justify-center mx-auto mb-4 shadow">
              <UploadCloud className="w-7 h-7" />
            </div>
            <h3 className="font-heading text-base font-bold text-on-surface dark:text-zinc-100 mb-1">
              Tap to upload or drag file
            </h3>
            <p className="text-xs text-on-surface-variant mb-5">
              Supported: JPG, PNG, PDF (Max 10MB)
            </p>
            <button
              type="button"
              className="min-h-[44px] px-6 rounded border border-primary text-primary font-semibold text-xs pointer-events-none"
            >
              Browse Files
            </button>
          </div>

          {/* Preview */}
          {selectedFiles.length > 0 && (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
              {selectedFiles.map((file, idx) => (
                <div key={idx} className="relative inline-block w-full">
                  <div 
                    className="w-full rounded-xl overflow-hidden border-2 border-primary/30 shadow-md bg-surface-container cursor-pointer transition-transform hover:scale-[1.02]"
                    onClick={() => fileInputRef.current?.click()}
                    title="Click to add/change files"
                  >
                    {file.type.startsWith('image/') ? (
                      <img
                        src={URL.createObjectURL(file)}
                        alt={`Prescription ${idx + 1}`}
                        className="w-full h-32 object-cover bg-white"
                      />
                    ) : (
                      <div className="w-full h-32 flex flex-col items-center justify-center gap-2 p-4">
                        <FileText className="w-8 h-8 text-primary" />
                        <span className="text-xs font-semibold text-on-surface text-center break-all line-clamp-2">{file.name}</span>
                      </div>
                    )}
                    <div className="px-2 py-1.5 bg-primary/5 flex items-center justify-between gap-1">
                      <p className="text-[10px] font-medium text-on-surface-variant truncate flex-1">{file.name}</p>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedFiles(prev => prev.filter((_, i) => i !== idx));
                        }}
                        className="min-h-[24px] min-w-[24px] rounded-full bg-error/10 text-error flex items-center justify-center hover:bg-error/20 transition-colors shrink-0"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Notes */}
          <div className="bg-surface-container-lowest dark:bg-zinc-900 border border-surface-variant dark:border-zinc-800 rounded-2xl p-4 shadow-sm">
            <div className="flex items-center gap-2 mb-2">
              <StickyNote className="w-4 h-4 text-primary" />
              <span className="text-xs font-bold text-on-surface dark:text-zinc-100">
                Note for Pharmacist (optional)
              </span>
            </div>
            <textarea
              value={orderNotes}
              onChange={(e) => setOrderNotes(e.target.value)}
              placeholder="Medicine no. 1 - 4 strips&#10;Medicine no. 2 - 2 strips&#10;Medicine no. 3 - 1 strip"
              rows={3}
              className="w-full px-3 py-2 rounded-lg border border-outline-variant bg-surface dark:bg-zinc-800 text-sm text-on-surface placeholder:text-on-surface-variant/50 focus:outline-none focus:border-primary transition-colors resize-none"
            />
          </div>

          {/* Actions */}
          <div className="space-y-3">
            <button
              onClick={goToStep2}
              disabled={isSubmitting}
              className="w-full min-h-[48px] bg-primary text-on-primary font-semibold rounded-md flex items-center justify-center gap-2 shadow text-sm transition-all disabled:opacity-50"
            >
              {isSubmitting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <>
                  <span>{selectedFiles.length > 0 ? 'Upload & Continue' : 'Continue without Prescription'}</span>
                  <ChevronRight className="w-4 h-4" />
                </>
              )}
            </button>
          </div>
        </div>
      )}

      {/* ═══════════════════════════════════════════ */}
      {/* STEP 2: List Medicines                     */}
      {/* ═══════════════════════════════════════════ */}
      {currentStep === 2 && (
        <div className="space-y-6 animate-in fade-in">
          <div>
            <h2 className="font-heading text-xl font-bold text-on-surface dark:text-zinc-100 mb-1">
              What do you need?
            </h2>
            <p className="text-xs text-on-surface-variant">
              List the medicines you'd like to order. Our pharmacist will verify and confirm pricing.
            </p>
          </div>

          {/* Patient Name */}
          <div className="bg-surface-container-lowest dark:bg-zinc-900 border border-surface-variant dark:border-zinc-800 rounded-2xl p-4 shadow-sm">
            <label className="block text-xs font-semibold text-on-surface-variant mb-1.5">
              Patient Name
            </label>
            <input
              type="text"
              value={patientName}
              onChange={(e) => setPatientName(e.target.value)}
              placeholder="e.g. Self, Mom, Dad..."
              className="w-full min-h-[44px] px-3 rounded-lg border border-outline-variant bg-surface dark:bg-zinc-800 text-sm text-on-surface placeholder:text-on-surface-variant/50 focus:outline-none focus:border-primary transition-colors"
            />
          </div>

          {/* Medicine Rows */}
          <div className="bg-surface-container-lowest dark:bg-zinc-900 border border-surface-variant dark:border-zinc-800 rounded-2xl p-4 shadow-sm space-y-3">
            <div className="flex items-center gap-2 mb-1">
              <Pill className="w-4 h-4 text-primary" />
              <span className="text-xs font-bold text-on-surface dark:text-zinc-100">Medicines</span>
            </div>

            {medicines.map((med, idx) => (
              <div key={med.id} className="flex items-center gap-1.5 sm:gap-2">
                <span className="text-xs text-on-surface-variant w-4 sm:w-5 flex-shrink-0 text-center font-bold">
                  {idx + 1}.
                </span>
                <input
                  type="text"
                  value={med.name}
                  onChange={(e) => updateMedicine(med.id, 'name', e.target.value)}
                  placeholder="Medicine name"
                  className="flex-1 min-w-0 min-h-[44px] px-3 rounded-xl border border-outline-variant bg-surface dark:bg-zinc-800 text-sm text-on-surface placeholder:text-on-surface-variant/50 focus:outline-none focus:border-primary transition-colors"
                />
                <input
                  type="number"
                  min="1"
                  value={med.quantity}
                  onFocus={(e) => e.target.select()}
                  onChange={(e) => {
                    const val = parseInt(e.target.value);
                    updateMedicine(med.id, 'quantity', isNaN(val) ? '' : val);
                  }}
                  className="w-14 sm:w-16 flex-shrink-0 min-h-[44px] px-1 text-center rounded-xl border border-outline-variant bg-surface dark:bg-zinc-800 text-sm text-on-surface focus:outline-none focus:border-primary transition-colors"
                />
                {medicines.length > 1 && (
                  <button
                    onClick={() => removeMedicineRow(med.id)}
                    className="w-8 h-8 flex-shrink-0 rounded-full text-error hover:bg-error/10 flex items-center justify-center transition-colors"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
            ))}

            <button
              onClick={addMedicineRow}
              className="w-full min-h-[40px] border border-dashed border-primary/40 text-primary font-semibold text-xs rounded-lg flex items-center justify-center gap-1.5 hover:bg-primary/5 transition-colors"
            >
              <Plus className="w-4 h-4" />
              <span>Add Medicine</span>
            </button>
          </div>


          {/* Pharmacist reassurance */}
          <div className="flex items-start gap-3 bg-primary/5 border border-primary/10 rounded-xl p-4">
            <CheckCircle2 className="w-5 h-5 text-primary flex-shrink-0 mt-0.5" />
            <div>
              <p className="text-xs font-semibold text-on-surface dark:text-zinc-100">
                Your order will be reviewed by our pharmacist
              </p>
              <p className="text-xs text-on-surface-variant mt-0.5">
                They'll verify medicines, check availability, and confirm the final price before your order is processed.
              </p>
            </div>
          </div>

          {/* Continue Button */}
          <button
            onClick={goToStep3}
            className="w-full min-h-[48px] bg-primary text-on-primary font-semibold rounded-md flex items-center justify-center gap-2 shadow text-sm transition-all"
          >
            <span>Continue to Address</span>
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* ═══════════════════════════════════════════ */}
      {/* STEP 3: Select Address & Place Order       */}
      {/* ═══════════════════════════════════════════ */}
      {currentStep === 3 && (
        <div className="space-y-6 animate-in fade-in">
          <div>
            <h2 className="font-heading text-xl font-bold text-on-surface dark:text-zinc-100 mb-1">
              Delivery Address
            </h2>
            <p className="text-xs text-on-surface-variant">
              Select where you'd like your medicines delivered.
            </p>
          </div>

          {/* Address Cards */}
          {addresses.length === 0 ? (
            <div className="bg-surface-container-lowest dark:bg-zinc-900 border border-surface-variant rounded-2xl p-6 text-center shadow-sm">
              <MapPin className="w-8 h-8 text-outline-variant mx-auto mb-2" />
              {isAddingAddress ? (
                <form onSubmit={handleSaveAddress} className="text-left space-y-3 mt-4">
                  <input type="text" aria-label="Recipient name" value={newName} onChange={e => setNewName(e.target.value)} placeholder="Recipient Name" className="w-full px-3 py-2 rounded-lg border border-outline-variant bg-surface text-sm focus:border-primary focus:outline-none" required />
                  <input type="text" aria-label="Street address" value={newStreet} onChange={e => setNewStreet(e.target.value)} placeholder="Street Address" className="w-full px-3 py-2 rounded-lg border border-outline-variant bg-surface text-sm focus:border-primary focus:outline-none" required />
                  <div className="grid grid-cols-2 gap-3">
                    <input type="text" aria-label="City" value={newCity} onChange={e => setNewCity(e.target.value)} placeholder="City" className="w-full px-3 py-2 rounded-lg border border-outline-variant bg-surface text-sm focus:border-primary focus:outline-none" required />
                    <input type="text" aria-label="State" value={newState} onChange={e => setNewState(e.target.value)} placeholder="State" className="w-full px-3 py-2 rounded-lg border border-outline-variant bg-surface text-sm focus:border-primary focus:outline-none" required />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <input type="text" aria-label="PIN code" value={newZip} onChange={e => setNewZip(e.target.value)} placeholder="PIN Code" inputMode="numeric" maxLength={6} className="w-full px-3 py-2 rounded-lg border border-outline-variant bg-surface text-sm focus:border-primary focus:outline-none" required />
                    <input type="tel" aria-label="Phone number" value={newPhone} onChange={e => setNewPhone(e.target.value)} placeholder="Phone Number" className="w-full px-3 py-2 rounded-lg border border-outline-variant bg-surface text-sm focus:border-primary focus:outline-none" required />
                  </div>
                  <div className="flex gap-3 pt-2">
                    <button type="button" onClick={() => setIsAddingAddress(false)} className="flex-1 py-2 rounded-lg border border-outline-variant text-sm font-semibold hover:bg-surface-container transition-colors">Cancel</button>
                    <button type="submit" disabled={savingAddress} className="flex-1 py-2 rounded-lg bg-primary text-on-primary text-sm font-semibold shadow disabled:opacity-50 flex justify-center items-center gap-2">{savingAddress ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Save'}</button>
                  </div>
                </form>
              ) : (
                <>
                  <p className="text-sm font-semibold text-on-surface mb-3">No saved addresses</p>
                  <button
                    onClick={() => setIsAddingAddress(true)}
                    className="min-h-[44px] px-6 rounded-md bg-primary text-on-primary text-xs font-semibold shadow"
                  >
                    Add Address
                  </button>
                </>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              {addresses.map((addr) => {
                const isSelected = addr.id === selectedAddressId;
                return (
                  <div
                    key={addr.id}
                    onClick={() => setSelectedAddressId(addr.id)}
                    className={`p-4 rounded-xl border transition-all cursor-pointer bg-surface-container-lowest dark:bg-zinc-900 ${
                      isSelected
                        ? 'border-primary border-2 shadow-md'
                        : 'border-surface-variant dark:border-zinc-800 hover:border-outline'
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      <div
                        className={`w-5 h-5 rounded-full border-2 flex items-center justify-center mt-0.5 flex-shrink-0 ${
                          isSelected ? 'border-primary' : 'border-outline-variant'
                        }`}
                      >
                        {isSelected && (
                          <div className="w-2.5 h-2.5 rounded-full bg-primary" />
                        )}
                      </div>
                      <div className="flex-1">
                        <div className="flex items-center gap-2 mb-1">
                          <span className="font-semibold text-sm text-on-surface dark:text-zinc-100">
                            {addr.recipient_name || 'Address'}
                          </span>
                          <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-surface-container dark:bg-zinc-800 text-on-surface-variant">
                            {addr.label}
                          </span>
                        </div>
                        <p className="text-xs text-on-surface-variant leading-relaxed">
                          {addr.street}
                          <br />
                          {addr.city}, {addr.state} {addr.zip}
                          <br />
                          Phone: {addr.phone || 'Not provided'}
                        </p>
                      </div>
                    </div>
                  </div>
                );
              })}

              {isAddingAddress ? (
                <form onSubmit={handleSaveAddress} className="bg-surface-container-lowest dark:bg-zinc-900 border border-surface-variant p-4 rounded-xl shadow-sm space-y-3">
                  <h3 className="text-sm font-semibold text-on-surface">New Address</h3>
                  <input type="text" aria-label="Recipient name" value={newName} onChange={e => setNewName(e.target.value)} placeholder="Recipient Name" className="w-full px-3 py-2 rounded-lg border border-outline-variant bg-surface text-sm focus:border-primary focus:outline-none" required />
                  <input type="text" aria-label="Street address" value={newStreet} onChange={e => setNewStreet(e.target.value)} placeholder="Street Address" className="w-full px-3 py-2 rounded-lg border border-outline-variant bg-surface text-sm focus:border-primary focus:outline-none" required />
                  <div className="grid grid-cols-2 gap-3">
                    <input type="text" aria-label="City" value={newCity} onChange={e => setNewCity(e.target.value)} placeholder="City" className="w-full px-3 py-2 rounded-lg border border-outline-variant bg-surface text-sm focus:border-primary focus:outline-none" required />
                    <input type="text" aria-label="State" value={newState} onChange={e => setNewState(e.target.value)} placeholder="State" className="w-full px-3 py-2 rounded-lg border border-outline-variant bg-surface text-sm focus:border-primary focus:outline-none" required />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <input type="text" aria-label="PIN code" value={newZip} onChange={e => setNewZip(e.target.value)} placeholder="PIN Code" inputMode="numeric" maxLength={6} className="w-full px-3 py-2 rounded-lg border border-outline-variant bg-surface text-sm focus:border-primary focus:outline-none" required />
                    <input type="tel" aria-label="Phone number" value={newPhone} onChange={e => setNewPhone(e.target.value)} placeholder="Phone Number" className="w-full px-3 py-2 rounded-lg border border-outline-variant bg-surface text-sm focus:border-primary focus:outline-none" required />
                  </div>
                  <div className="flex gap-3 pt-2">
                    <button type="button" onClick={() => setIsAddingAddress(false)} className="flex-1 py-2 rounded-lg border border-outline-variant text-sm font-semibold hover:bg-surface-container transition-colors">Cancel</button>
                    <button type="submit" disabled={savingAddress} className="flex-1 py-2 rounded-lg bg-primary text-on-primary text-sm font-semibold shadow disabled:opacity-50 flex justify-center items-center gap-2">{savingAddress ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Save Address'}</button>
                  </div>
                </form>
              ) : (
                <button
                  onClick={() => setIsAddingAddress(true)}
                  className="w-full min-h-[44px] border border-dashed border-primary/40 text-primary font-semibold text-xs rounded-xl flex items-center justify-center gap-1.5 hover:bg-primary/5 transition-colors"
                >
                  <Plus className="w-4 h-4" />
                  <span>Add New Address</span>
                </button>
              )}
            </div>
          )}

          {/* Order Summary Preview */}
          <div className="bg-surface-container-lowest dark:bg-zinc-900 border border-surface-variant dark:border-zinc-800 rounded-2xl p-4 shadow-sm">
            <h3 className="text-xs font-bold text-on-surface dark:text-zinc-100 mb-3">
              Order Summary
            </h3>
            {(uploadedUrl || reorderData?.prescriptionId) && (
              <div className="flex items-center gap-2 text-xs text-on-surface-variant mb-2">
                <FileText className="w-4 h-4 text-primary" />
                <span>{reorderData ? 'Uses your saved prescription' : 'Prescription uploaded'}</span>
              </div>
            )}
            {medicines.filter((m) => m.name.trim()).length > 0 && (
              <div className="space-y-1">
                {medicines
                  .filter((m) => m.name.trim())
                  .map((m, i) => (
                    <div key={i} className="flex items-center justify-between text-xs text-on-surface-variant">
                      <span>{m.name}</span>
                      <span className="font-semibold">× {Number(m.quantity) || 1}</span>
                    </div>
                  ))}
              </div>
            )}
            {patientName && (
              <div className="mt-2 text-xs text-on-surface-variant">
                Patient: <span className="font-semibold">{patientName}</span>
              </div>
            )}
          </div>

          {/* Place Order */}
          <div className="fixed bottom-16 lg:bottom-0 left-0 right-0 bg-surface-container-lowest dark:bg-zinc-900 border-t border-surface-variant dark:border-zinc-800 p-4 pb-safe z-40 shadow-lg">
            <div className="max-w-2xl mx-auto flex flex-col gap-3">
              <label className="flex items-start gap-2.5 cursor-pointer group">
                <div className="relative flex items-center justify-center mt-0.5">
                  <input
                    type="checkbox"
                    checked={agreedToTerms}
                    onChange={(e) => setAgreedToTerms(e.target.checked)}
                    className="peer appearance-none w-4 h-4 border-2 border-outline-variant rounded bg-surface-container-lowest checked:bg-primary checked:border-primary transition-colors cursor-pointer"
                  />
                  <div className="absolute inset-0 pointer-events-none opacity-0 peer-checked:opacity-100 flex items-center justify-center">
                    <svg className="w-3 h-3 text-on-primary" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                    </svg>
                  </div>
                </div>
                <span className="text-[11px] text-on-surface-variant leading-relaxed">
                  I confirm that any prescription I provide is valid, and I agree to the{' '}
                  <button onClick={(e) => { e.preventDefault(); onNavigate('/terms-of-service'); }} className="text-primary hover:underline font-semibold">Terms of Service</button> and{' '}
                  <button onClick={(e) => { e.preventDefault(); onNavigate('/privacy-policy'); }} className="text-primary hover:underline font-semibold">Privacy Policy</button>.
                </span>
              </label>

              <p className="text-[10px] text-on-surface-variant text-center">
                💊 Pricing will be confirmed by our pharmacist after review
              </p>
              <button
                onClick={handlePlaceOrder}
                disabled={!selectedAddressId || !agreedToTerms || isSubmitting}
                className="w-full min-h-[48px] bg-primary hover:bg-primary/90 text-on-primary font-semibold rounded-md flex items-center justify-center gap-2 shadow text-sm transition-all disabled:opacity-50"
              >
                {isSubmitting ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <>
                    <Send className="w-4 h-4" />
                    <span>Place Order</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
    </>
  );
};
