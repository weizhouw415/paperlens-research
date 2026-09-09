import type { Metadata } from 'next';
import './globals.css';
export const metadata: Metadata = {
  title: 'PaperLens · 论文调研助手',
  icons: { icon: '/favicon.svg' },
  description:
    '从研究方向到读懂论文。检索 arXiv 最新论文，阅读原文，进行中英对照翻译与论文问答。',
};
export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  );
}
