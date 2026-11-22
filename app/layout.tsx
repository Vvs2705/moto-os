import "./globals.css";
import type { Metadata, Viewport } from "next";
import { Barlow, Barlow_Condensed, JetBrains_Mono } from "next/font/google";

// Fontes auto-hospedadas no build (sem requisição ao Google no navegador do cliente).
const barlow = Barlow({ subsets: ["latin"], weight: ["400", "500", "600", "700"], display: "swap", variable: "--font-barlow" });
const barlowCondensed = Barlow_Condensed({ subsets: ["latin"], weight: ["500", "600"], display: "swap", variable: "--font-barlow-condensed" });
const jetbrainsMono = JetBrains_Mono({ subsets: ["latin"], weight: ["400", "600"], display: "swap", variable: "--font-jetbrains-mono" });

export const metadata: Metadata = { title: "Moto-OS — Gestão de oficina", description: "Sistema de gestão para oficinas de motos: ordens de serviço, estoque, caixa e portal do cliente" };
export const viewport: Viewport = { themeColor: "#080a0f", colorScheme: "dark" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="pt-BR" className={`${barlow.variable} ${barlowCondensed.variable} ${jetbrainsMono.variable}`}>
      <body>{children}</body>
    </html>
  );
}
