'use client'
import { IRoomDetails } from '@/components/CallList';
import axios from 'axios';
import { useRouter } from 'next/navigation';
import React, { useCallback, useEffect, useState } from 'react'
import { ArrowRight, CalendarIcon, Search } from "lucide-react"
import { Gold, Swoosh } from '@/components/home/HomeShared'
import { PageHero, SitePage, cardCls, containerCls, sectionCls } from '@/components/home/SitePage'
import { Card, CardContent, CardHeader } from "@/components/ui/card"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import Link from 'next/link';

function isOneHourLeft(startTime:string) {
  const targetTime:any = new Date(startTime);
  const currentTime:any = new Date();

  // Calculate the difference in milliseconds
  const difference = targetTime - currentTime;

  // Check if the time is over or 1 hour (3600000 ms) or less remains
  return difference <= 3600000;
}

const CountdownTimer = ({ startTime }: {startTime: string}) => {
  const [timeLeft, setTimeLeft] = useState("");

  useEffect(() => {
    const updateTimer = () => {
      const targetTime:any = new Date(startTime);
      const currentTime:any = new Date();
      const difference = targetTime - currentTime;

      if (difference <= 0) {
        setTimeLeft("Meeting in Progress");
      } else {
        const hours = Math.floor((difference / (1000 * 60 * 60)) % 24);
        const minutes = Math.floor((difference / (1000 * 60)) % 60);
        const seconds = Math.floor((difference / 1000) % 60);
        setTimeLeft(`${hours}h ${minutes}m ${seconds}s`);
      }
    };

    // Update the timer every second
    const timerId = setInterval(updateTimer, 1000);
    return () => clearInterval(timerId);
  }, [startTime]);

  return (
    <>{timeLeft}</>
  );
};

function formatDateTimeWithDayAndAmPm(date: Date): string {
  const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const dayName = dayNames[date.getDay()]; // Get day name from array based on day index
  const day = String(date.getDate()).padStart(2, '0'); // Get day with leading zero if needed
  let hours = date.getHours();
  const ampm = hours >= 12 ? 'PM' : 'AM';
  hours = hours % 12 || 12; // Convert hours to 12-hour format
  const minutes = String(date.getMinutes()).padStart(2, '0'); // Get minutes with leading zero if needed

  return `${dayName}, ${day} ${hours}:${minutes} ${ampm}`;
}

const formatDate = (date: Date): string => {
  const options: Intl.DateTimeFormatOptions = { year: 'numeric', month: 'long', day: 'numeric' };
  return date.toLocaleDateString('en-US', options);
};

function isToday(dateString: string) {
  const inputDate = new Date(dateString);
  const today = new Date();

  return (
    inputDate.getFullYear() === today.getFullYear() &&
    inputDate.getMonth() === today.getMonth() &&
    inputDate.getDate() === today.getDate()
  );
}


// Function to get day name from date
const getDayName = (date: Date): string => {
  const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  return dayNames[date.getDay()];
};

const PublicMeetingsPage = () => {
  const [publicRooms, setPublicRooms] = useState<IRoomDetails[]>([]);
  const router = useRouter()
  const fallbackImage = '/images/avatar-3.png'

  async function getPublicRooms() {
    try {
      const res = await axios.get(`/api/v1/get-rooms?public=true`);

      setPublicRooms(res.data?.rooms);
    } catch (error) {
      console.log(error)

    }
  }

  useEffect(() => {
    getPublicRooms();
  }, [])

  // Homepage search box links here as /meetings?q=...
  const [query, setQuery] = useState('')
  useEffect(() => {
    setQuery(new URLSearchParams(window.location.search).get('q')?.trim().toLowerCase() || '')
  }, [])

  const visibleRooms = (publicRooms || []).filter((room) =>
    !query ||
    room.description?.toLowerCase().includes(query) ||
    room.user?.name?.toLowerCase().includes(query)
  )


  const [draft, setDraft] = useState('')
  useEffect(() => { setDraft(query) }, [query])

  return (
    <SitePage>
      <PageHero
        eyebrow="Latest public meetings"
        title={<>Join Upcoming <Gold>Public Meetings</Gold></>}
        sub="We offer both Public and Private meetings. Only Public meetings (live and scheduled) will be shown here so everyone can join and be part of the conversation."
      >
        <form
          onSubmit={(e) => { e.preventDefault(); setQuery(draft.trim().toLowerCase()) }}
          className="mx-auto mt-[2rem] flex max-w-[760px] items-center gap-3 rounded-2xl border border-[#DCE6F4] bg-white p-[0.5rem] pl-[1.25rem] text-left shadow-[0_14px_30px_-20px_rgba(11,28,71,0.45)]"
        >
          <Search size={24} className="shrink-0 text-[#5B6880]" />
          <input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Search public meetings by topic, host, or keyword..."
            className="min-w-0 flex-1 border-none bg-transparent py-[0.5rem] text-base text-[#0B1C47] outline-none placeholder:text-[#7A869B]"
          />
          <button type="submit" className="rounded-xl bg-[#0B1C40] px-[1.5rem] py-[0.75rem] text-base font-semibold text-white transition hover:bg-[#13306B]">
            Search
          </button>
        </form>
      </PageHero>

      <section className={`${sectionCls} !pt-[1rem]`}>
        <Swoosh corner="br" />
        <div className={containerCls}>
          {visibleRooms.length > 0 ? (
            <div className="grid grid-cols-1 gap-[1.5rem] sm:grid-cols-2 lg:grid-cols-3">
              {visibleRooms.map((room: IRoomDetails) => {
                const canJoin = isOneHourLeft(room.scheduleTime as string)
                return (
                  <div key={room._id} className={`${cardCls} flex flex-col overflow-hidden`}>
                    <img className="h-[220px] w-full object-cover" src={room.image?.url || fallbackImage} alt="" />
                    <div className="flex flex-1 flex-col p-[1.25rem]">
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex min-w-0 items-center gap-3">
                          <Avatar>
                            <AvatarImage src={room.user?.avatar} alt={room.user?.name} />
                            <AvatarFallback>{room.user?.name.slice(0, 1).toUpperCase()}</AvatarFallback>
                          </Avatar>
                          <h2 className="m-0 truncate text-base font-semibold text-[#0B1C47]">{room.user?.name}</h2>
                        </div>
                        <span className="shrink-0 rounded-full bg-[#FFF1D0] px-[0.75rem] py-[0.25rem] text-xs font-semibold text-[#B7700A]">
                          <CountdownTimer startTime={room.scheduleTime as string} />
                        </span>
                      </div>
                      <p className="m-0 mt-[0.75rem] flex-1 text-sm leading-relaxed text-[#2B3A55]">{room.description?.slice(0, 100)}</p>
                      {canJoin ? (
                        <Link href={`/meeting/${room._id}`} className="home-gold-btn mt-[1.25rem] inline-flex items-center justify-center gap-2 self-start rounded-full px-[1.5rem] py-[0.625rem] text-sm font-semibold">
                          Join Now <ArrowRight size={16} />
                        </Link>
                      ) : (
                        <span className="mt-[1.25rem] inline-flex cursor-not-allowed items-center gap-2 self-start rounded-full border-2 border-[#D5E1F2] px-[1.5rem] py-[0.5rem] text-sm font-semibold text-[#9AA6BA]" title="Opens one hour before the start time">
                          Join Now <ArrowRight size={16} />
                        </span>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          ) : (
            <div className={`${cardCls} mx-auto max-w-[640px] p-[2.5rem] text-center`}>
              <CalendarIcon size={44} strokeWidth={1.6} className="mx-auto text-[#E9A21B]" />
              <h2 className="m-0 mt-[1rem] text-2xl font-bold text-[#0B1C47]">
                {query ? `No public meetings match "${query}"` : 'No public meetings scheduled right now'}
              </h2>
              <p className="m-0 mt-[0.5rem] text-base text-[#5B6880]">Check back soon, or host your own from the dashboard.</p>
            </div>
          )}
        </div>
      </section>
    </SitePage>
  )
}

export default PublicMeetingsPage