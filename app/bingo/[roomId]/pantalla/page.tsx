import ScreenClient from "./ScreenClient";
import { inviteMetadata } from "@/lib/inviteMetadata";

type Props = { params: Promise<{ roomId: string }> };

export async function generateMetadata({ params }: Props) {
  const { roomId } = await params;
  return inviteMetadata("bingo", roomId.toUpperCase());
}

/** Fiesta presencial: a TV or projector shows the drum, the caller and the table; every phone is a card. */
export default async function BingoScreenPage({ params }: Props) {
  const { roomId } = await params;
  return <ScreenClient roomId={roomId.toUpperCase()} />;
}
