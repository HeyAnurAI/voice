export const metadata = { title: "Voice in Next.js" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body style={{ fontFamily: "system-ui", maxWidth: 640, margin: "48px auto" }}>
        {children}
      </body>
    </html>
  );
}
