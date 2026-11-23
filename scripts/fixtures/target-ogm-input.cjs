// Merged two-row Excel header: six identity cells, eleven TAG cells,
// eleven OGM cells and TOTAL. Numeric text reproduces the supplied example.
const branches = ['BKS','MKS','MDN','SMD','BTG','PSN','ABN','PLU2','BYL','KDR2','MDO2'];
const rawBranches = ['SCZ1','SEZ1','SFZ1','SGZ1','SHZ1','SLZ1','SNZ1','SOZ1','SQZ1','SRZ1','SSZ1'];
const values = [1356,1122,313,409,1619,738,32,738,521,240,575];
const textValues = ['1.356','1.122','313','409','1.619','738','32','738','521','240','575'];
const main = Array(29).fill('');
['NO','BUYER','PLU','DESCP','MEKANISME_PROMO','C2'].forEach((value,index)=>{main[index]=value;});
main[6]='TAG'; main[17]='TARGET OGM /Toko X   Jta'; main[28]='TOTAL';
const sub = [...Array(6).fill(''),...branches,...branches,''];
const data = [1,'CLAUDIA YOSEPIN BR SEMBIRING','108391','FRISIAN FLAG UHT LOWFAT946ML',
  'POTONGAN HARGA - HARGA CORET 23000---21800','\u00a0 12&#x20;',
  ...branches.map(()=>'T'),...textValues.map(value=>'\u00a0   '+value+'&#x20;'),'\u00a0 7.664&#x20;'];
module.exports = {
  branches,rawBranches,values,
  rows:[main,sub,data],
  // Copy/export variant with merged placeholders collapsed, as in the pasted table.
  flattenedRows:[['NO','BUYER','PLU','DESCP','MEKANISME_PROMO','C2','TAG','TARGET OGM /Toko X Jta','TOTAL'],
    [...branches,...branches],data]
};
