import { PrintZine } from '../../../print/PrintZine';

/** Route `print-zine`: /print/zine/:id, the bare page the hidden PrintService window prints to PDF. */
export default function PrintZineRoute({ params }: { params: Record<string, string> }) {
  return <PrintZine id={params.id ?? ''} />;
}
