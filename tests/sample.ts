export const sample = `Karura received:
Fresh milk 55
Yoghurt 250ml 2
Yoghurt 300ml 11
Yoghurt 500ml 6

Karura report:
Fresh milk opening 20
Received 40
Total 60
Paid in advance 5
Morning tea 0.25
Sales 50
Balance 10
Total sales 3375

Yoghurt 500ml opening 20
Sales 4
Balance 14
Total 320

Yoghurt 300ml opening 40
Sales 10
Balance 30
Total 500

Yoghurt 250ml opening 50
Sales 12
Balance 39
Total 480

Mala 500ml sales 2
Total 120

Mala 250ml sales 3
Balance 7
Total 90

Cash deposit 2000
Cash balance 100
Total sales 4885`;
export const products = [['Fresh milk','1L',75],['Yoghurt','250ml',40],['Yoghurt','300ml',50],['Yoghurt','500ml',80],['Mala','250ml',30],['Mala','500ml',60]]
  .map(([name, size, price], i) => ({ id: String(i), name: name as string, size: size as string, price: price as number }));
