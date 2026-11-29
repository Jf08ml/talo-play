import BingoClient from "./BingoClient";
import { inviteMetadata } from "@/lib/inviteMetadata";

type Props = { params: Promise<{ roomId: string }> };

export async function generateMetadata({ params }: Props) {
  const { roomId } = await params;
  return inviteMetadata("bingo", roomId.toUpperCase());
}

export default async function BingoRoomPage({ params }: Props) {
  const { roomId } = await params;
  return <BingoClient roomId={roomId.toUpperCase()} />;
}
