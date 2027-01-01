import { useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  getListCustomerRefundCasesQueryKey, getListVendorRefundCasesQueryKey, getListAdminRefundCasesQueryKey,
  getDownloadRefundCaseEvidenceQueryKey, useListCustomerRefundCases, useListVendorRefundCases, useListAdminRefundCases,
  useAddRefundCaseMessage, useUploadRefundCaseEvidence, useDecideRefundCase, useDownloadRefundCaseEvidence,
  useRecordRefundForManualProviderProcessing,
  type RefundCase,
} from "@workspace/api-client-react";
import { Bone, EmptyState, ErrorState, btn } from "@/components/states";
import { errorMessage, formatDate, formatRand } from "@/lib/format";

type Audience = "customer"|"vendor"|"admin";
const LABEL: Record<string,string> = { submitted:"Submitted", awaiting_vendor:"Awaiting vendor", under_review:"Under review", approved:"Decision recorded: approved", rejected:"Decision recorded: declined", refund_pending:"Awaiting provider confirmation", refunded:"Provider confirmed refunded", escalated:"Escalated", closed:"Closed" };
const DECISION_OPTIONS: Record<RefundCase["status"], string[]> = {
  submitted: ["under_review", "awaiting_vendor", "rejected", "escalated"],
  awaiting_vendor: ["under_review", "approved", "rejected", "escalated"],
  under_review: ["awaiting_vendor", "approved", "rejected", "escalated"],
  approved: ["closed"],
  rejected: ["under_review", "closed"],
  refund_pending: ["escalated"],
  refunded: ["closed"],
  escalated: ["under_review", "approved", "rejected"],
  closed: [],
};
const invalidateKeys = [getListCustomerRefundCasesQueryKey(),getListVendorRefundCasesQueryKey(),getListAdminRefundCasesQueryKey()];

export function EvidenceDownload({caseId,evidenceId,fileName}:{caseId:number;evidenceId:number;fileName:string}) {
  const query = useDownloadRefundCaseEvidence(caseId,evidenceId,{query:{enabled:false,queryKey:getDownloadRefundCaseEvidenceQueryKey(caseId,evidenceId)}});
  const download = async () => { const result = await query.refetch(); if(result.data){const url=URL.createObjectURL(result.data);const anchor=document.createElement("a");anchor.href=url;anchor.download=fileName;anchor.click();URL.revokeObjectURL(url);} };
  return <button type="button" disabled={query.isFetching} onClick={()=>void download()} className="text-left text-sm font-semibold text-primary underline underline-offset-4" data-testid={`button-download-evidence-${caseId}-${evidenceId}`}>{query.isFetching?"Preparing file…":fileName}{query.isError?<span className="block text-xs text-destructive">Could not download. Try again.</span>:null}</button>;
}

export function CaseThread({item,audience}:{item:RefundCase;audience:Audience}) {
  const client=useQueryClient();
  const [message,setMessage]=useState("");
  const [file,setFile]=useState<File|null>(null);
  const [decision,setDecision]=useState({status:"under_review",responsibility:item.responsibility,amount:"",note:""});
  const addMessage=useAddRefundCaseMessage();
  const upload=useUploadRefundCaseEvidence({request:{headers:{"x-file-name":file?.name??"evidence","Content-Type":file?.type||"application/octet-stream"}}});
  const decide=useDecideRefundCase();
  const recordRefund=useRecordRefundForManualProviderProcessing();
  const refresh=()=>invalidateKeys.forEach(queryKey=>void client.invalidateQueries({queryKey}));
  const availableDecisions=DECISION_OPTIONS[item.status];
  const selectedDecisionStatus=availableDecisions.includes(decision.status)?decision.status:availableDecisions[0];
  const send=(event:FormEvent)=>{event.preventDefault();if(!message.trim())return;addMessage.mutate({caseId:item.id,data:{message:message.trim()}},{onSuccess:()=>{setMessage("");refresh();}});};
  const uploadFile=(event:FormEvent)=>{event.preventDefault();if(!file)return;upload.mutate({caseId:item.id,data:file},{onSuccess:()=>{setFile(null);refresh();}});};
  const submitDecision=(event:FormEvent)=>{event.preventDefault();if(!selectedDecisionStatus||decision.note.trim().length<8)return;const approvedAmountCents=selectedDecisionStatus==="approved"?Math.round(Number(decision.amount)*100):null;if(selectedDecisionStatus==="approved"&&(!Number.isInteger(approvedAmountCents)||approvedAmountCents===null||approvedAmountCents<1||approvedAmountCents>item.requestedAmountCents))return;decide.mutate({caseId:item.id,data:{status:selectedDecisionStatus as "under_review"|"awaiting_vendor"|"approved"|"rejected"|"escalated"|"closed",responsibility:decision.responsibility as RefundCase["responsibility"],approvedAmountCents,decisionNote:decision.note.trim()}},{onSuccess:refresh});};
  const recordForProvider=()=>recordRefund.mutate({caseId:item.id,data:{confirmManualProviderProcessing:true}},{onSuccess:refresh});
  const canReply=audience==="admin"
    ? !["closed","refunded","rejected"].includes(item.status)
    : !["closed","refunded","rejected","approved"].includes(item.status);
  const allowedFile=!file||["application/pdf","image/jpeg","image/png","image/webp"].includes(file.type);
  return <article className="rounded-2xl border border-border bg-background p-4 md:p-5" data-testid={`refund-case-${item.id}`}>
    <div className="flex flex-wrap justify-between gap-3"><div><p className="font-mono text-xs text-muted-foreground">{item.reference} · Order {item.orderNumber}</p><h3 className="mt-1 text-lg font-bold">{item.storeName}</h3></div><span className="h-fit rounded-full bg-secondary px-3 py-1 text-xs font-bold" data-testid={`status-case-${item.id}`}>{LABEL[item.status]??item.status.replaceAll("_"," ")}</span></div>
    <div className="mt-4 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2"><p><span className="text-muted-foreground">Reason:</span> {item.reasonCode.replaceAll("_"," ")}</p><p><span className="text-muted-foreground">Requested:</span> <strong>{formatRand(item.requestedAmountCents)}</strong></p>{item.approvedAmountCents!==null?<p><span className="text-muted-foreground">Decision amount:</span> <strong>{formatRand(item.approvedAmountCents)}</strong></p>:null}<p><span className="text-muted-foreground">Responsibility:</span> {item.responsibility.replaceAll("_"," ")}</p></div>
    <p className="mt-3 whitespace-pre-wrap text-sm leading-relaxed">{item.description}</p>
    {item.decisionNote?<div className="mt-3 rounded-xl border border-saffron/40 bg-saffron/10 p-3 text-sm"><strong>Decision note:</strong> {item.decisionNote}<p className="mt-1 text-xs text-muted-foreground">An admin decision records the case outcome only. It does not mean a payment provider processed a refund.</p></div>:null}
    <div className="mt-4 border-t border-border pt-4"><p className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Conversation</p>{item.messages.length?<ol className="mt-3 space-y-3">{item.messages.map(m=><li key={m.id} className="rounded-xl bg-card p-3" data-testid={`case-message-${m.id}`}><div className="flex flex-wrap justify-between gap-2 text-xs"><strong>{m.authorName} · {m.authorRole}</strong><time className="text-muted-foreground">{formatDate(m.createdAt,true)}</time></div><p className="mt-1 whitespace-pre-wrap text-sm">{m.message}</p></li>)}</ol>:<p className="mt-2 text-sm text-muted-foreground">No replies yet.</p>}</div>
    {item.evidence.length?<div className="mt-4 border-t border-border pt-4"><p className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Evidence</p><ul className="mt-2 space-y-2">{item.evidence.map(e=><li key={e.id} className="flex flex-wrap justify-between gap-2"><EvidenceDownload caseId={item.id} evidenceId={e.id} fileName={e.fileName}/><span className="text-xs text-muted-foreground">{(e.sizeBytes/1024).toFixed(0)} KB · {formatDate(e.createdAt)}</span></li>)}</ul></div>:null}
    {canReply?<div className="mt-4 grid gap-4 border-t border-border pt-4 md:grid-cols-2">
      <form onSubmit={send}><label className="block text-sm font-semibold">Reply to this case<textarea data-testid={`input-case-reply-${item.id}`} rows={3} maxLength={4000} value={message} onChange={e=>setMessage(e.target.value)} className="mt-1.5 w-full rounded-xl border border-input bg-card p-3" placeholder="Share a clear update or response"/></label><button disabled={!message.trim()||addMessage.isPending} className={`${btn.outline} mt-2`} data-testid={`button-send-case-reply-${item.id}`}>{addMessage.isPending?"Sending…":"Send reply"}</button></form>
      <form onSubmit={uploadFile}><label className="block text-sm font-semibold">Attach supporting evidence<input type="file" accept="application/pdf,image/jpeg,image/png,image/webp" onChange={e=>setFile(e.target.files?.[0]??null)} className="mt-2 block w-full text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-secondary file:px-3 file:py-2" data-testid={`input-case-evidence-${item.id}`}/></label><p className="mt-1 text-xs text-muted-foreground">PDF or image, up to 10 MB.</p><button disabled={!file||file.size>10485760||!allowedFile||upload.isPending} className={`${btn.outline} mt-2`} data-testid={`button-upload-evidence-${item.id}`}>{upload.isPending?"Uploading…":"Upload evidence"}</button>{file&&file.size>10485760?<p className="mt-1 text-xs text-destructive">Choose a file smaller than 10 MB.</p>:null}{file&&!allowedFile?<p className="mt-1 text-xs text-destructive">That file type is not supported.</p>:null}</form>
    </div>:null}
      {audience === "admin" && availableDecisions.length > 0 ? (
        <form onSubmit={submitDecision} className="mt-4 border-t border-border pt-4">
          <p className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Admin case decision</p>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <label className="text-sm font-semibold">Case status
              <select value={selectedDecisionStatus} onChange={e => setDecision({ ...decision, status: e.target.value })} className="mt-1 block h-11 w-full rounded-xl border border-input bg-card px-3" data-testid={`select-case-status-${item.id}`}>
                {availableDecisions.map(value => <option key={value} value={value}>{value.replaceAll("_", " ")}</option>)}
              </select>
            </label>
            <label className="text-sm font-semibold">Responsibility
              <select value={decision.responsibility} onChange={e => setDecision({ ...decision, responsibility: e.target.value as RefundCase["responsibility"] })} className="mt-1 block h-11 w-full rounded-xl border border-input bg-card px-3" data-testid={`select-case-responsibility-${item.id}`}>
                {["vendor", "platform", "delivery_partner", "customer", "unresolved"].map(value => <option key={value} value={value}>{value.replaceAll("_", " ")}</option>)}
              </select>
            </label>
            {selectedDecisionStatus === "approved" ? (
              <label className="text-sm font-semibold">Approved amount (R)
                <input required type="number" min="0.01" max={(item.requestedAmountCents / 100).toFixed(2)} step="0.01" value={decision.amount} onChange={e => setDecision({ ...decision, amount: e.target.value })} className="mt-1 block h-11 w-full rounded-xl border border-input bg-card px-3" data-testid={`input-case-approved-amount-${item.id}`} />
              </label>
            ) : null}
            <label className="text-sm font-semibold sm:col-span-2">Decision note
              <textarea required minLength={8} maxLength={2000} rows={3} value={decision.note} onChange={e => setDecision({ ...decision, note: e.target.value })} className="mt-1 block w-full rounded-xl border border-input bg-card p-3" placeholder="Explain the decision and next step" data-testid={`input-case-decision-note-${item.id}`} />
            </label>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">This records TableFive's case decision. No refund is sent or confirmed by this action.</p>
          <button disabled={decide.isPending || !selectedDecisionStatus || (selectedDecisionStatus === "approved" && decision.responsibility === "unresolved")} className={`${btn.primary} mt-3`} data-testid={`button-decide-case-${item.id}`}>{decide.isPending ? "Recording…" : "Record decision"}</button>
        </form>
      ) : null}
     {audience==="admin"&&item.status==="approved"&&item.approvedAmountCents!==null?<div className="mt-4 border-t border-border pt-4"><p className="text-sm text-muted-foreground">This action records an approved refund for separate manual processing. It does not contact Paystack.</p><button type="button" disabled={recordRefund.isPending} onClick={recordForProvider} className={`${btn.outline} mt-2`} data-testid={`button-record-refund-${item.id}`}>{recordRefund.isPending?"Recording…":"Record for manual processing"}</button></div>:null}
     {addMessage.isError||upload.isError||decide.isError||recordRefund.isError?<p role="alert" className="mt-3 text-sm text-destructive">{errorMessage(addMessage.error??upload.error??decide.error??recordRefund.error,"The case update did not save.")}</p>:null}
  </article>;
}

export function RefundCaseList({audience}:{audience:Audience}) {
  const customer=useListCustomerRefundCases({query:{enabled:audience==="customer",queryKey:getListCustomerRefundCasesQueryKey()}});
  const vendor=useListVendorRefundCases({query:{enabled:audience==="vendor",queryKey:getListVendorRefundCasesQueryKey()}});
  const admin=useListAdminRefundCases({query:{enabled:audience==="admin",queryKey:getListAdminRefundCasesQueryKey()}});
  const result=audience==="customer"?customer:audience==="vendor"?vendor:admin;
  const data=result.data??[];
  return <section className="mt-10" aria-labelledby={`cases-${audience}`}><div className="mb-4"><p className="text-xs font-bold uppercase tracking-[.18em] text-primary">Casework</p><h2 id={`cases-${audience}`} className="mt-1 text-2xl font-extrabold">{audience==="customer"?"Refund cases":audience==="vendor"?"Cases for your store":"Refund case desk"}</h2><p className="mt-1 text-sm text-muted-foreground">{audience==="admin"?"Review the account, responsibility, and evidence before recording a decision.":audience==="vendor"?"Respond only to cases assigned to your store.": "Track updates and share supporting details from your order ticket."}</p></div>
    {result.isError?<ErrorState title="Refund cases did not load" onRetry={()=>void result.refetch()}/>:result.isLoading?<div className="space-y-3"><Bone className="h-44"/><Bone className="h-44"/></div>:!data.length?<EmptyState title="No refund cases" body={audience==="vendor"?"Cases for this store will appear here when a customer raises one.":"Cases linked to your orders will appear here when created from an order ticket."}/>:<div className="space-y-4">{data.map(item=><CaseThread key={item.id} item={item} audience={audience}/>)}</div>}
  </section>;
}

export { invalidateKeys };
