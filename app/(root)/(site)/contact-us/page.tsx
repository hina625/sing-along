"use client"
import React from 'react'
import { Headphones, Mail, MapPin, Send } from 'lucide-react'
import { Gold, IconTile, Swoosh } from '@/components/home/HomeShared'
import { PageHero, SitePage, cardCls, containerCls, sectionCls } from '@/components/home/SitePage'

const fieldCls = 'w-full rounded-xl border border-[#D5E1F2] bg-[#F8FBFF] px-[1rem] py-[0.875rem] text-base text-[#0B1C47] outline-none transition placeholder:text-[#9AA6BA] focus:border-[#E9A21B] focus:bg-white focus:ring-2 focus:ring-[#F2B035]/25'
const labelCls = 'mb-[0.5rem] block text-xs font-bold uppercase tracking-[0.18em] text-[#0B1C47]'

const contactInfo = [
  { icon: Mail, text: 'info@hgsingalong.com', href: 'mailto:info@hgsingalong.com' },
  { icon: MapPin, text: 'Global Virtual Operations' },
  { icon: Headphones, text: 'Priority Digital Support' },
]

const ContactUsPage = () => {
  return (
    <SitePage>
      <PageHero
        eyebrow="Contact"
        title={<>Get in <Gold>Touch</Gold></>}
        sub="Have questions? We'd love to hear from you. Send us a message and we'll respond as soon as possible."
      />

      <section className={`${sectionCls} !pt-[1rem]`}>
        <Swoosh corner="br" />
        <div className={containerCls}>
          <div className="mx-auto grid max-w-[1100px] grid-cols-1 gap-[1.5rem] lg:grid-cols-[1fr_2fr]">
            <div className="flex flex-col gap-[1rem]">
              {contactInfo.map(({ icon: Icon, text, href }) => (
                <div key={text} className={`${cardCls} flex items-center gap-[1rem] !rounded-2xl p-[1.25rem]`}>
                  <IconTile size="sm"><Icon size={20} /></IconTile>
                  {href ? (
                    <a href={href} className="text-base font-semibold !text-[#0B1C47] hover:!text-[#E2900C]">{text}</a>
                  ) : (
                    <span className="text-base font-semibold text-[#0B1C47]">{text}</span>
                  )}
                </div>
              ))}
            </div>

            <div className={`${cardCls} p-[1.5rem] md:p-[2.5rem]`}>
              <form method="post" action="http://localhost/hgsingalong/contact-us" className="space-y-5">
                <input
                  type="hidden"
                  name="_token"
                  defaultValue="sPNoaGFatpeqYOkOhC0B0xvqouxAeQO6SHDjG7MW"
                />

                <div className="grid grid-cols-1 gap-[1.25rem] md:grid-cols-2">
                  <div>
                    <label className={labelCls}>Full Name</label>
                    <input className={fieldCls} type="text" placeholder="Enter your full name" name="name" required minLength={3} />
                  </div>
                  <div>
                    <label className={labelCls}>Email Address</label>
                    <input className={fieldCls} type="email" placeholder="example@gmail.com" name="email" required minLength={10} />
                  </div>
                </div>

                <div>
                  <label className={labelCls}>Your Country</label>
                  <input className={fieldCls} name="country" type="text" placeholder="Enter your country" required minLength={2} />
                </div>

                <div>
                  <label className={labelCls}>Message</label>
                  <textarea
                    className={`${fieldCls} min-h-[160px] resize-none`}
                    name="message"
                    placeholder="How can we help you today?"
                    rows={5}
                    minLength={10}
                    required
                  />
                </div>

                <button type="submit" className="home-gold-btn inline-flex w-full items-center justify-center gap-[0.75rem] rounded-full px-[2rem] py-[0.875rem] text-lg font-semibold sm:w-auto">
                  <Send size={20} /> Send Message
                </button>
              </form>
            </div>
          </div>
        </div>
      </section>
    </SitePage>
  )
}

export default ContactUsPage
