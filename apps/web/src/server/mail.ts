import nodemailer from 'nodemailer'
import { env } from './env'

export async function sendSignInLink(to: string, link: string) {
  const settings = env.mail
  if (!settings) throw new Error('Email is not set up. Set SMTP_HOST and the other SMTP settings.')
  const { host, port, user, password, from } = settings
  const isLocal = host === 'localhost' || host === '127.0.0.1'
  const transport = nodemailer.createTransport({ host, port, secure: port === 465, requireTLS: port !== 465 && !isLocal, ...(user && { auth: { user, pass: password } }) })
  await transport.sendMail({
    from,
    to,
    subject: 'Your sign-in link',
    text: `Open this link on your phone to sign in. It works once, for 10 minutes.\n\n${link}\n\nIf you did not ask for it, you can ignore this email.`,
  })
}
