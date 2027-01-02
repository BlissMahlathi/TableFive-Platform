import { useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  getListFinancialPoliciesQueryKey, getListDeliveryPartnersQueryKey, getListStoreDeliveryPoliciesQueryKey,
  useListFinancialPolicies, useCreateFinancialPolicyDraft, useActivateFinancialPolicy,
  useListDeliveryPartners, useCreateDeliveryPartner, useListStoreDeliveryPolicies, useUpdateStoreDeliveryPolicy,
} from "@workspace/api-client-react";
import { Bone, EmptyState, ErrorState, btn } from "@/components/states";
import { errorMessage, formatDate } from "@/lib/format";

export function AdminFinanceRules() {
  const client = useQueryClient();
  const policies = useListFinancialPolicies();
  const partners = useListDeliveryPartners();
  const delivery = useListStoreDeliveryPolicies();
  const createPolicy = useCreateFinancialPolicyDraft();
  const activate = useActivateFinancialPolicy();
  const createPartner = useCreateDeliveryPartner();
  const updateDelivery = useUpdateStoreDeliveryPolicy();
  const [rate, setRate] = useState("");
  const [reason, setReason] = useState("");
  const [partnerName, setPartnerName] = useState("");
  const [effectiveAt, setEffectiveAt] = useState("");
  const [overrides, setOverrides] = useState<{storeId:string;rate:string;reference:string}[]>([]);
  const [deliveryEdits, setDeliveryEdits] = useState<Record<number, { party: string; partnerId: string; fee: string }>>({});
  const refresh = () => [getListFinancialPoliciesQueryKey(), getListDeliveryPartnersQueryKey(), getListStoreDeliveryPoliciesQueryKey()].forEach(queryKey => void client.invalidateQueries({ queryKey }));
  const savePolicy = (event: FormEvent) => {
    event.preventDefault();
    const bps = rate.trim() ? Math.round(Number(rate) * 100) : null;
    if ((bps !== null && (!Number.isFinite(bps) || bps < 0 || bps > 10000)) || reason.trim().length < 8 || overrides.some(x=>!Number.isInteger(Number(x.storeId))||Number(x.storeId)<1||!x.reference.trim()||!x.rate.trim()||!Number.isFinite(Number(x.rate))||Number(x.rate)<0||Number(x.rate)>100)) return;
    createPolicy.mutate({ data: { commissionRateBps: bps, changeReason: reason.trim(), vendorOverrides: overrides.map(x=>({storeId:Number(x.storeId),commissionRateBps:Math.round(Number(x.rate)*100),agreementReference:x.reference.trim()})) } }, { onSuccess: () => { refresh(); setReason(""); setRate(""); setOverrides([]); } });
  };
  const addPartner = (event: FormEvent) => { event.preventDefault(); if (!partnerName.trim()) return; createPartner.mutate({ data: { name: partnerName.trim() } }, { onSuccess: () => { refresh(); setPartnerName(""); } }); };
  return <section className="mt-12 space-y-8" aria-label="Commercial rules">
    <div className="flex flex-wrap items-start justify-between gap-3"><div className="min-w-0 flex-1"><p className="text-xs font-bold uppercase tracking-[.18em] text-primary">Commercial guardrails</p><h2 className="mt-2 text-2xl font-extrabold sm:text-3xl">Rules before money moves</h2></div><span className="shrink-0 rounded-full border border-border bg-card px-3 py-1.5 text-xs font-semibold">Payout activation disabled</span></div>
    <div className="grid gap-6 lg:grid-cols-[.85fr_1.15fr]">
      <form onSubmit={savePolicy} className="rounded-3xl border border-border bg-card p-5 md:p-6">
        <h3 className="text-xl font-bold">Draft commission policy</h3><p className="mt-1 text-sm text-muted-foreground">Leave the rate blank when no rate has been agreed. A draft does not change payouts.</p>
        <label className="mt-5 block text-sm font-semibold">Commission rate (%) <span className="font-normal text-muted-foreground">— optional</span><input data-testid="input-policy-rate" type="number" min="0" max="100" step="0.01" value={rate} onChange={e=>setRate(e.target.value)} placeholder="No agreed rate" className="mt-1.5 h-11 w-full rounded-xl border border-input bg-background px-3"/></label>
        <label className="mt-4 block text-sm font-semibold">Reason for change<textarea data-testid="input-policy-reason" required minLength={8} maxLength={1000} value={reason} onChange={e=>setReason(e.target.value)} rows={3} className="mt-1.5 w-full rounded-xl border border-input bg-background p-3" placeholder="Record the agreement or commercial context"/></label>
        <div className="mt-4"><div className="flex items-center justify-between gap-2"><p className="text-sm font-semibold">Vendor-specific agreements <span className="font-normal text-muted-foreground">— optional</span></p><button type="button" className="text-sm font-semibold text-primary underline underline-offset-4" onClick={()=>setOverrides(v=>[...v,{storeId:"",rate:"",reference:""}])} data-testid="button-add-policy-override">Add agreement</button></div>
          {overrides.map((x,index)=><div key={index} className="mt-2 grid grid-cols-2 gap-2"><input aria-label="Store ID" type="number" min="1" placeholder="Store ID" value={x.storeId} onChange={e=>setOverrides(v=>v.map((row,i)=>i===index?{...row,storeId:e.target.value}:row))} className="h-10 rounded-lg border border-input bg-background px-2" data-testid={`input-override-store-${index}`}/><input aria-label="Agreed rate percent" type="number" min="0" max="100" step=".01" placeholder="Rate %" value={x.rate} onChange={e=>setOverrides(v=>v.map((row,i)=>i===index?{...row,rate:e.target.value}:row))} className="h-10 rounded-lg border border-input bg-background px-2" data-testid={`input-override-rate-${index}`}/><input aria-label="Agreement reference" value={x.reference} maxLength={300} onChange={e=>setOverrides(v=>v.map((row,i)=>i===index?{...row,reference:e.target.value}:row))} placeholder="Agreement reference" className="h-10 rounded-lg border border-input bg-background px-2" data-testid={`input-override-reference-${index}`}/><button type="button" onClick={()=>setOverrides(v=>v.filter((_,i)=>i!==index))} className="text-sm font-semibold text-destructive" data-testid={`button-remove-override-${index}`}>Remove</button></div>)}
        </div>
        {createPolicy.isError ? <p className="mt-3 text-sm text-destructive" role="alert">{errorMessage(createPolicy.error,"Policy draft did not save.")}</p>:null}
        <button className={`${btn.primary} mt-4`} disabled={createPolicy.isPending} data-testid="button-create-policy">{createPolicy.isPending?"Saving draft…":"Save policy draft"}</button>
      </form>
      <div className="rounded-3xl border border-border bg-card p-5 md:p-6"><h3 className="text-xl font-bold">Policy history</h3>
        {policies.isError?<ErrorState title="Policies did not load" onRetry={()=>void policies.refetch()}/>:policies.isLoading?<Bone className="mt-4 h-28"/>:!policies.data?.length?<EmptyState title="No policy recorded" body="An empty history means no commission rate is agreed yet."/>:<ul className="mt-4 divide-y divide-border">
          {policies.data.map(p=><li key={p.id} className="py-4" data-testid={`policy-${p.id}`}><div className="flex flex-wrap justify-between gap-3"><div><span className="rounded-full bg-secondary px-2.5 py-1 text-xs font-bold uppercase">{p.status}</span><p className="mt-2 text-2xl font-extrabold tabular-nums">{p.commissionRateBps===null?"No agreed rate":`${(p.commissionRateBps/100).toFixed(2)}%`}</p></div><span className="text-xs text-muted-foreground">{formatDate(p.createdAt,true)}</span></div><p className="mt-2 text-sm">{p.changeReason}</p>{p.vendorOverrides.length?<p className="mt-2 text-xs text-muted-foreground">{p.vendorOverrides.length} documented vendor agreement{p.vendorOverrides.length===1?"":"s"}</p>:null}
            {p.status==="draft"?<div className="mt-4 flex flex-wrap items-end gap-2"><label className="text-xs font-semibold">Effective date<input type="datetime-local" value={effectiveAt} onChange={e=>setEffectiveAt(e.target.value)} className="mt-1 block h-10 rounded-lg border border-input bg-background px-2" data-testid={`input-policy-effective-${p.id}`}/></label><button type="button" disabled={!effectiveAt||p.commissionRateBps===null||activate.isPending} onClick={()=>activate.mutate({policyId:p.id,data:{effectiveAt:new Date(effectiveAt).toISOString()}},{onSuccess:refresh})} className={btn.outline} data-testid={`button-activate-policy-${p.id}`}>{activate.isPending?"Activating…":"Approve & activate"}</button></div>:null}
          </li>)}
        </ul>}
        {activate.isError?<p className="mt-2 text-sm text-destructive" role="alert">{errorMessage(activate.error,"Policy activation failed.")}</p>:null}
      </div>
    </div>
    <div className="rounded-3xl border border-border bg-card p-5 md:p-6"><div className="flex flex-wrap items-end justify-between gap-4"><div><h3 className="text-xl font-bold">Delivery responsibility</h3><p className="text-sm text-muted-foreground">Record who coordinates delivery for each eligible store.</p></div>
      <form onSubmit={addPartner} className="flex w-full gap-2 sm:w-auto"><input aria-label="Delivery partner name" value={partnerName} onChange={e=>setPartnerName(e.target.value)} placeholder="Partner name" className="min-w-0 flex-1 rounded-xl border border-input bg-background px-3 sm:w-48" data-testid="input-delivery-partner"/><button className={btn.outline} disabled={createPartner.isPending} data-testid="button-add-delivery-partner">{createPartner.isPending?"Adding…":"Add partner"}</button></form></div>
      {partners.isError||delivery.isError?<ErrorState title="Delivery settings did not load" onRetry={()=>{void partners.refetch();void delivery.refetch();}}/>:delivery.isLoading||partners.isLoading?<Bone className="mt-5 h-24"/>:!delivery.data?.length?<EmptyState title="No store delivery policies" body="Store delivery arrangements will appear here when available."/>:<ul className="mt-5 divide-y divide-border">
        {delivery.data.map(store=>{const edit=deliveryEdits[store.storeId]??{party:store.responsibleParty??"",partnerId:store.deliveryPartnerId?.toString()??"",fee:store.coordinationFeeCents===null?"":(store.coordinationFeeCents/100).toFixed(2)};return <li key={store.storeId} className="grid gap-3 py-4 md:grid-cols-[1fr_1.8fr] md:items-center" data-testid={`delivery-store-${store.storeId}`}><div><p className="font-bold">{store.storeName}</p><p className="text-xs text-muted-foreground">{store.offersDelivery?"Offers delivery":"Delivery not offered"} · {store.effectiveAt?`Effective ${formatDate(store.effectiveAt)}`:"No policy recorded"}</p></div><div className="flex flex-wrap gap-2"><select aria-label={`Responsible party for ${store.storeName}`} value={edit.party} onChange={e=>setDeliveryEdits(v=>({...v,[store.storeId]:{...edit,party:e.target.value}}))} className="h-10 flex-1 rounded-lg border border-input bg-background px-2" data-testid={`select-delivery-party-${store.storeId}`}><option value="">Choose responsibility</option><option value="vendor">Vendor</option><option value="delivery_partner">Delivery partner</option><option value="platform">TableFive</option></select>{edit.party==="delivery_partner"?<select aria-label={`Delivery partner for ${store.storeName}`} value={edit.partnerId} onChange={e=>setDeliveryEdits(v=>({...v,[store.storeId]:{...edit,partnerId:e.target.value}}))} className="h-10 flex-1 rounded-lg border border-input bg-background px-2" data-testid={`select-delivery-partner-${store.storeId}`}><option value="">Select partner</option>{partners.data?.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select>:null}<input aria-label={`Coordination fee for ${store.storeName}`} type="number" min="0" step=".01" placeholder="Fee R" value={edit.fee} onChange={e=>setDeliveryEdits(v=>({...v,[store.storeId]:{...edit,fee:e.target.value}}))} className="h-10 w-28 rounded-lg border border-input bg-background px-2" data-testid={`input-delivery-fee-${store.storeId}`}/><button type="button" disabled={!edit.party||updateDelivery.isPending||(edit.party==="delivery_partner"&&!edit.partnerId)} onClick={()=>updateDelivery.mutate({storeId:store.storeId,data:{responsibleParty:edit.party as "vendor"|"platform"|"delivery_partner",deliveryPartnerId:edit.party==="delivery_partner"?Number(edit.partnerId):null,coordinationFeeCents:edit.fee===""?null:Math.round(Number(edit.fee)*100)}},{onSuccess:refresh})} className={btn.outline} data-testid={`button-save-delivery-${store.storeId}`}>Save</button></div></li>})}
      </ul>}
       {updateDelivery.isError||createPartner.isError?<p className="mt-3 text-sm text-destructive" role="alert">{errorMessage(updateDelivery.error??createPartner.error,"Delivery arrangement did not save.")}</p>:null}
       <p className="mt-3 text-xs text-muted-foreground">Partner delivery stays unavailable for checkout until TableFive confirms and records a supported provider settlement destination.</p>
    </div>
    <p className="text-xs text-muted-foreground">These records capture policy intent only. They do not enable payouts, initiate provider actions, or move funds.</p>
  </section>;
}
