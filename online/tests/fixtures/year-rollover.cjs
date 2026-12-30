// Synthetic v5 archive. All amounts are integer cents.
module.exports=function decemberArchive(){
  const common={owner:'Ada',account_id:'bank',category:'test'};
  const recurring=(id,title,day,amount,kind)=>({
    ...common,id,title,amount_cents:amount,schedule_type:kind,frequency:'monthly',
    start_on:'2026-12-01',due_day:day,active:true,track_payments:true
  });
  const salary=recurring('salary','Stipendio',10,200000,'income');
  const rent=recurring('rent','Affitto',15,30000,'other');
  const loan={
    ...common,id:'loan',title:'Prestito',schedule_type:'financing',amount_cents:20000,
    first_due_on:'2026-12-28',installment_count:3,interval_months:1,paid_before:0,active:true,
    finance14:{type:'loan',initial:57000,asOf:'2026-12-28',balance:38000,rows:[
      ['2026-12-28',19000,1000,38000],['2027-01-28',19000,1000,19000],['2027-02-28',19000,1000,0]
    ]}
  };
  return {
    format:'quadra-family-v1',version:5,created_at:'2026-12-01',accounts_initialized:true,
    members:[{id:'m1',name:'Ada',active:true}],categories:[{id:'test',name:'Prova',group:'Test'}],
    accounts:[{id:'bank',type:'bank',account_kind:'personal',owner:'Ada',active:true,
      label:'Conto di prova',opening_on:'2026-12-01',opening_cents:100000}],
    statements:[{id:'dec',account_id:'bank',period_start:'2026-12-01',period_end:'2026-12-31',
      opening_cents:100000,closing_cents:250000}],
    recurring:[salary,rent],payment_plans:[loan],budgets:[],goals:[],import_rules:[],
    transactions:[salary,rent,loan].map(item=>({
      ...common,id:'dec-'+item.id,merchant:item.title,amount_cents:item.amount_cents,
      occurred_on:'2026-12-'+(item.due_day||28),kind:item===salary?'income':'expense',
      payment_ref_kind:item===loan?'payment_plan':'recurring',payment_ref_id:item.id,
      payment_slot:item===loan?'1':'2026-12',confidence:'verificato'
    }))
  };
};
