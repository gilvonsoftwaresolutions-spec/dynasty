import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { SECTIONS } from '@/modules/navigation/sections';
import { PageHeader } from '@/shared/ui/page-header';

// Stands in for each screen until its task adds a page at the same address.
export const dynamicParams = false;

export const generateStaticParams = () => SECTIONS.map(({ slug }) => ({ section: slug }));

type Props = Readonly<{ params: Promise<{ section: string }> }>;

async function find(params: Props['params']) {
  const { section } = await params;
  return SECTIONS.find((s) => s.slug === section) ?? notFound();
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return { title: `${(await find(params)).label} | Dynasty Metro Admin` };
}

export default async function SectionPage({ params }: Props) {
  const { label } = await find(params);
  return <PageHeader title={label} description="This screen is not available yet." />;
}
