import AsyncStorage from '@react-native-async-storage/async-storage';
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

// App language: English, Hindi (Devanagari) or Hinglish (Hindi in Roman letters).
//
// Text is looked up by its English wording, so a screen keeps reading naturally:
//   t('Book a ride')                      -> "राइड बुक करें" / "Ride book karo"
//   t('{n} min away', { n: 4 })           -> "4 मिनट दूर"
// AppText, Button, Field and TabItem translate plain string children by themselves, so most
// static text needs no change. Anything missing from the dictionary stays in English.

export type Lang = 'en' | 'hi' | 'hinglish';

export const LANGUAGES: { id: Lang; label: string; sample: string }[] = [
  { id: 'hi', label: 'हिंदी', sample: 'राइड बुक करें' },
  { id: 'hinglish', label: 'Hinglish', sample: 'Ride book karo' },
  { id: 'en', label: 'English', sample: 'Book a ride' },
];

const STORAGE_KEY = 'eride.language';

type Vars = Record<string, string | number>;

// [Hindi, Hinglish]
const dict: Record<string, [string, string]> = {
  // ---- Common ---------------------------------------------------------------------------------
  Home: ['होम', 'Home'],
  Rides: ['राइड्स', 'Rides'],
  Profile: ['प्रोफ़ाइल', 'Profile'],
  Requests: ['रिक्वेस्ट', 'Requests'],
  Earnings: ['कमाई', 'Kamai'],
  Phone: ['फ़ोन', 'Phone'],
  Email: ['ईमेल', 'Email'],
  Payment: ['भुगतान', 'Payment'],
  Cash: ['नकद', 'Cash'],
  '(Cash)': ['(नकद)', '(Cash)'],
  'Not added': ['नहीं जोड़ा', 'Nahi joda'],
  Status: ['स्थिति', 'Status'],
  Online: ['ऑनलाइन', 'Online'],
  Offline: ['ऑफ़लाइन', 'Offline'],
  Passenger: ['सवारी', 'Passenger'],
  'Service provider': ['कैप्टन (ड्राइवर)', 'Captain (driver)'],
  'SERVICE PROVIDER': ['कैप्टन (ड्राइवर)', 'CAPTAIN (DRIVER)'],
  PASSENGER: ['सवारी', 'PASSENGER'],
  CAPTAIN: ['कैप्टन', 'CAPTAIN'],
  'Submit Aadhaar, PAN, licence, RC and a live photo on the MTUK website. Pickup unlocks after admin approval.': [
    'MTUK वेबसाइट पर आधार, PAN, लाइसेंस, RC और लाइव फ़ोटो जमा करें। एडमिन की मंज़ूरी के बाद राइड मिलेंगी।',
    'MTUK website pe Aadhaar, PAN, licence, RC aur live photo submit karo. Admin approve kare uske baad rides milengi.',
  ],
  VEHICLE: ['गाड़ी', 'GAADI'],
  Vehicle: ['गाड़ी', 'Gaadi'],
  Number: ['नंबर', 'Number'],
  Model: ['मॉडल', 'Model'],
  Documents: ['दस्तावेज़', 'Documents'],
  Verified: ['सत्यापित', 'Verified'],
  'Pending review': ['जाँच बाकी', 'Jaanch baaki'],
  'In review': ['जाँच में', 'Jaanch mein'],
  'Log out': ['लॉग आउट', 'Log out'],
  'Sign out': ['साइन आउट', 'Sign out'],
  'About Us': ['हमारे बारे में', 'Humare baare mein'],
  'M-TUK Innovations · Mission · Founders': ['M-TUK Innovations · मिशन · संस्थापक', 'M-TUK Innovations · Mission · Founders'],
  Call: ['कॉल', 'Call'],
  Pickup: ['पिकअप', 'Pickup'],
  Drop: ['ड्रॉप', 'Drop'],
  Sharing: ['शेयरिंग', 'Sharing'],
  Private: ['प्राइवेट', 'Private'],
  'Private ride': ['प्राइवेट राइड', 'Private ride'],
  'E-Rickshaw': ['ई-रिक्शा', 'E-Rickshaw'],
  'Just now': ['अभी-अभी', 'Abhi-abhi'],
  '{n} min ago': ['{n} मिनट पहले', '{n} min pehle'],
  'Today, {time}': ['आज, {time}', 'Aaj, {time}'],
  'Yesterday, {time}': ['कल, {time}', 'Kal, {time}'],
  'Good morning': ['सुप्रभात', 'Good morning'],
  'Good afternoon': ['नमस्ते', 'Namaste'],
  'Good evening': ['शुभ संध्या', 'Good evening'],
  'Try again': ['फिर कोशिश करें', 'Phir try karo'],
  'Open settings': ['सेटिंग खोलें', 'Settings kholo'],
  'Allow location': ['लोकेशन की अनुमति दें', 'Location allow karo'],
  'Finding location…': ['लोकेशन ढूँढ रहे हैं…', 'Location dhoondh rahe hain…'],
  'Finding your location…': ['आपकी लोकेशन ढूँढ रहे हैं…', 'Aapki location dhoondh rahe hain…'],
  'Current location': ['अभी की लोकेशन', 'Abhi ki location'],
  'GPS location': ['GPS लोकेशन', 'GPS location'],
  'Location permission is needed to set your pickup. Tap "Allow location" to try again.': [
    'पिकअप सेट करने के लिए लोकेशन की अनुमति चाहिए। फिर से कोशिश करने के लिए "लोकेशन की अनुमति दें" दबाएँ।',
    'Pickup set karne ke liye location permission chahiye. "Location allow karo" dabao.',
  ],
  'Location permission is blocked. Open app settings and allow Location.': [
    'लोकेशन की अनुमति बंद है। ऐप सेटिंग खोलकर लोकेशन चालू करें।',
    'Location permission band hai. App settings kholo aur Location allow karo.',
  ],
  'Location (GPS) is off. Turn it on to set your pickup automatically.': [
    'लोकेशन (GPS) बंद है। पिकअप अपने आप सेट करने के लिए इसे चालू करें।',
    'Location (GPS) band hai. Pickup apne aap set karne ke liye ise on karo.',
  ],
  'Could not get your GPS location. Move to an open area and tap "Try again".': [
    'आपकी GPS लोकेशन नहीं मिली। खुली जगह पर जाकर "फिर कोशिश करें" दबाएँ।',
    'GPS location nahi mili. Khuli jagah pe jaao aur "Phir try karo" dabao.',
  ],

  // ---- Ride status ----------------------------------------------------------------------------
  'Finding driver': ['ड्राइवर ढूँढ रहे हैं', 'Driver dhoondh rahe'],
  'On the way': ['रास्ते में', 'Raaste mein'],
  Arrived: ['पहुँच गए', 'Pahunch gaye'],
  'On ride': ['सफ़र में', 'Safar mein'],
  Completed: ['पूरी हुई', 'Poori hui'],
  Cancelled: ['रद्द', 'Cancel'],
  'Request sent': ['रिक्वेस्ट भेजी गई', 'Request bhej di'],
  'Looking for a nearby e-rickshaw.': ['पास का ई-रिक्शा ढूँढ रहे हैं।', 'Paas ka e-rickshaw dhoondh rahe hain.'],
  'Driver on the way': ['ड्राइवर आ रहे हैं', 'Driver aa rahe hain'],
  'They are heading to your pickup.': ['वे आपके पिकअप की ओर आ रहे हैं।', 'Woh aapke pickup ki taraf aa rahe hain.'],
  'Driver has arrived': ['ड्राइवर पहुँच गए', 'Driver pahunch gaye'],
  'Meet them and share the OTP.': ['उनसे मिलें और OTP बताएँ।', 'Unse milo aur OTP batao.'],
  'Ride started': ['राइड शुरू', 'Ride shuru'],
  'The fare stays the same until you drop.': ['ड्रॉप तक किराया वही रहेगा।', 'Drop tak kiraya wahi rahega.'],
  'Finding your e-rickshaw': ['आपका ई-रिक्शा ढूँढ रहे हैं', 'Aapka e-rickshaw dhoondh rahe hain'],
  'Your driver is on the way': ['आपका ड्राइवर आ रहा है', 'Aapka driver aa raha hai'],
  'Your driver has arrived': ['आपका ड्राइवर पहुँच गया है', 'Aapka driver pahunch gaya hai'],
  'You are on the ride': ['आप सफ़र में हैं', 'Aap safar mein hain'],
  'Ride completed': ['राइड पूरी हुई', 'Ride poori hui'],
  'Ride cancelled': ['राइड रद्द हुई', 'Ride cancel hui'],
  'Head to the pickup': ['पिकअप की ओर चलें', 'Pickup ki taraf chalo'],
  'Waiting at the pickup': ['पिकअप पर इंतज़ार', 'Pickup pe intezaar'],
  'Ride in progress': ['राइड चल रही है', 'Ride chal rahi hai'],
  'Trip completed': ['ट्रिप पूरी हुई', 'Trip poori hui'],
  'Trip cancelled': ['ट्रिप रद्द हुई', 'Trip cancel hui'],
  'New request': ['नई रिक्वेस्ट', 'Nayi request'],
  'I have arrived': ['मैं पहुँच गया', 'Main pahunch gaya'],
  'Start ride': ['राइड शुरू करें', 'Ride shuru karo'],
  'Complete ride': ['राइड पूरी करें', 'Ride poori karo'],
  '{n} PASSENGER': ['{n} सवारी', '{n} SAWARI'],
  '{n} PASSENGERS': ['{n} सवारी', '{n} SAWARI'],
  SHARING: ['शेयरिंग', 'SHARING'],
  PRIVATE: ['प्राइवेट', 'PRIVATE'],
  'Whole e-rickshaw just for you. No other passenger.': ['पूरा ई-रिक्शा सिर्फ़ आपके लिए। कोई दूसरी सवारी नहीं।', 'Poora e-rickshaw sirf aapke liye. Koi doosri sawari nahi.'],
  'Sharing · {n} seat': ['शेयरिंग · {n} सीट', 'Sharing · {n} seat'],
  'Sharing · {n} seats': ['शेयरिंग · {n} सीट', 'Sharing · {n} seats'],

  // ---- Welcome / auth -------------------------------------------------------------------------
  'Choose your language': ['अपनी भाषा चुनें', 'Apni bhasha chuno'],
  'You can change it later from Profile.': ['इसे बाद में प्रोफ़ाइल से बदल सकते हैं।', 'Ise baad mein Profile se badal sakte ho.'],
  Language: ['भाषा', 'Bhasha'],
  Continue: ['आगे बढ़ें', 'Aage badho'],
  'Ride tracking': ['राइड ट्रैकिंग', 'Ride tracking'],
  'Ride requests': ['राइड रिक्वेस्ट', 'Ride requests'],
  'First ride': ['पहली राइड', 'Pehli ride'],
  'Nagar rides': ['नगर की राइड', 'Nagar rides'],
  'Nagar trips': ['नगर के ट्रिप', 'Nagar trips'],
  Live: ['लाइव', 'Live'],
  Free: ['फ़्री', 'Free'],
  Local: ['लोकल', 'Local'],
  Daily: ['रोज़', 'Roz'],
  'Real-time e-rickshaw booking in your nagar.': ['आपके नगर में तुरंत ई-रिक्शा बुकिंग।', 'Aapke nagar mein turant e-rickshaw booking.'],
  'Real-time e-rickshaw booking for passengers and local service providers.': [
    'सवारियों और लोकल ड्राइवरों के लिए तुरंत ई-रिक्शा बुकिंग।',
    'Sawariyon aur local drivers ke liye turant e-rickshaw booking.',
  ],
  'Go online, accept nearby e-rickshaw trips and track what you earn.': [
    'ऑनलाइन हों, पास की ट्रिप लें और अपनी कमाई देखें।',
    'Online ho jao, paas ki trips lo aur apni kamai dekho.',
  ],
  Login: ['लॉगिन', 'Login'],
  'Create account': ['अकाउंट बनाएँ', 'Account banao'],
  'Sign in as captain': ['कैप्टन के रूप में साइन इन', 'Captain sign in'],
  'Get started': ['शुरू करें', 'Shuru karo'],
  'New captain? Become a partner': ['नए कैप्टन? पार्टनर बनें', 'Naye captain? Partner bano'],
  'Become a driver partner': ['ड्राइवर पार्टनर बनें', 'Driver partner bano'],
  'Welcome back': ['फिर से स्वागत है', 'Welcome back'],
  'Sign in to your service provider account.': ['अपने कैप्टन अकाउंट में साइन इन करें।', 'Apne captain account mein sign in karo.'],
  'Sign in to book an e-rickshaw.': ['ई-रिक्शा बुक करने के लिए साइन इन करें।', 'E-rickshaw book karne ke liye sign in karo.'],
  Password: ['पासवर्ड', 'Password'],
  'Email OTP': ['ईमेल OTP', 'Email OTP'],
  'Your password': ['आपका पासवर्ड', 'Aapka password'],
  'Sign in': ['साइन इन', 'Sign in'],
  'Signing in…': ['साइन इन हो रहा है…', 'Sign in ho raha hai…'],
  OTP: ['OTP', 'OTP'],
  'Enter OTP': ['OTP डालें', 'OTP daalo'],
  'Send OTP': ['OTP भेजें', 'OTP bhejo'],
  'Verify OTP': ['OTP जाँचें', 'OTP verify karo'],
  'Please wait': ['कृपया रुकें', 'Thoda ruko'],
  'Send a new code': ['नया कोड भेजें', 'Naya code bhejo'],
  'We will email you an OTP to sign in.': ['साइन इन के लिए हम आपको ईमेल पर OTP भेजेंगे।', 'Sign in ke liye hum email pe OTP bhejenge.'],
  'An OTP is on its way to your email.': ['OTP आपके ईमेल पर भेजा जा रहा है।', 'OTP aapke email pe aa raha hai.'],
  'Become a partner': ['पार्टनर बनें', 'Partner bano'],
  'Create an account': ['अकाउंट बनाएँ', 'Account banao'],
  'Want to book a ride instead?': ['राइड बुक करनी है?', 'Ride book karni hai?'],
  'Drive an e-rickshaw instead?': ['ई-रिक्शा चलाना है?', 'E-rickshaw chalana hai?'],
  Verify: ['जाँच', 'Verify'],
  Account: ['अकाउंट', 'Account'],
  'Enter a valid email.': ['सही ईमेल डालें।', 'Sahi email daalo.'],
  'Email verified. Now add your name and password.': ['ईमेल सत्यापित हुआ। अब अपना नाम और पासवर्ड डालें।', 'Email verify ho gaya. Ab naam aur password daalo.'],
  'Enter your full name.': ['अपना पूरा नाम डालें।', 'Apna poora naam daalo.'],
  'Enter a 10-digit mobile number.': ['10 अंकों का मोबाइल नंबर डालें।', '10 digit ka mobile number daalo.'],
  'Use at least 6 characters.': ['कम से कम 6 अक्षर रखें।', 'Kam se kam 6 characters rakho.'],
  'Enter the vehicle number.': ['गाड़ी का नंबर डालें।', 'Gaadi ka number daalo.'],
  'Enter the vehicle model.': ['गाड़ी का मॉडल डालें।', 'Gaadi ka model daalo.'],
  'Verify your email': ['अपना ईमेल सत्यापित करें', 'Apna email verify karo'],
  'We will send an OTP. After that you can create the account.': ['हम एक OTP भेजेंगे। उसके बाद आप अकाउंट बना सकते हैं।', 'Hum OTP bhejenge. Uske baad account bana sakte ho.'],
  'Create your account': ['अपना अकाउंट बनाएँ', 'Apna account banao'],
  'Add your name, password and e-rickshaw details.': ['अपना नाम, पासवर्ड और ई-रिक्शा की जानकारी डालें।', 'Naam, password aur e-rickshaw ki details daalo.'],
  'Add your name and a password to finish.': ['पूरा करने के लिए नाम और पासवर्ड डालें।', 'Poora karne ke liye naam aur password daalo.'],
  'Sending code…': ['कोड भेज रहे हैं…', 'Code bhej rahe hain…'],
  'Use a different email': ['दूसरा ईमेल इस्तेमाल करें', 'Doosra email use karo'],
  'Full name': ['पूरा नाम', 'Poora naam'],
  'Mobile number': ['मोबाइल नंबर', 'Mobile number'],
  'At least 6 characters': ['कम से कम 6 अक्षर', 'Kam se kam 6 characters'],
  'Registration number': ['रजिस्ट्रेशन नंबर', 'Registration number'],
  'Creating account…': ['अकाउंट बन रहा है…', 'Account ban raha hai…'],
  'Continue your journey': ['अपना सफ़र जारी रखें', 'Apna safar jaari rakho'],
  'Join MTUK Nagar Ride': ['MTUK Nagar Ride से जुड़ें', 'MTUK Nagar Ride join karo'],
  'Choose how you want to use the app.': ['चुनें कि आप ऐप कैसे इस्तेमाल करेंगे।', 'Chuno ki app kaise use karoge.'],
  'Book a nearby e-rickshaw and see the fare before you ride.': ['पास का ई-रिक्शा बुक करें और बैठने से पहले किराया देखें।', 'Paas ka e-rickshaw book karo aur baithne se pehle kiraya dekho.'],
  'Go online, accept e-rickshaw trips, and track what you earn.': ['ऑनलाइन हों, ट्रिप लें और अपनी कमाई देखें।', 'Online ho jao, trips lo aur kamai dekho.'],
  'You can switch roles anytime by logging out.': ['लॉग आउट करके आप कभी भी भूमिका बदल सकते हैं।', 'Log out karke kabhi bhi role badal sakte ho.'],

  // ---- Passenger home -------------------------------------------------------------------------
  'Where to?': ['कहाँ जाना है?', 'Kahan jaana hai?'],
  'Pickup: {place}': ['पिकअप: {place}', 'Pickup: {place}'],
  'First ride free · No surge · Pay in cash': ['पहली राइड फ़्री · कोई सर्ज नहीं · नकद भुगतान', 'Pehli ride free · Koi surge nahi · Cash mein pay karo'],
  'Open full map': ['पूरा नक्शा खोलें', 'Poora map kholo'],
  'RIDE AGAIN': ['फिर से जाएँ', 'PHIR SE JAAO'],
  'Previous drop': ['पिछला ड्रॉप', 'Pichla drop'],
  '{distance} away · {area}': ['{distance} दूर · {area}', '{distance} door · {area}'],
  'POPULAR NEAR YOU': ['आपके पास लोकप्रिय जगहें', 'AAPKE PAAS POPULAR JAGAH'],
  'POPULAR NEAR YOU · {city}': ['आपके पास लोकप्रिय · {city}', 'AAPKE PAAS POPULAR · {city}'],
  'Finding popular places around you…': ['आपके आसपास की जगहें ढूँढ रहे हैं…', 'Aas-paas ki jagah dhoondh rahe hain…'],
  'Turn on location to see popular places near you.': ['पास की लोकप्रिय जगहें देखने के लिए लोकेशन चालू करें।', 'Paas ki popular jagah dekhne ke liye location on karo.'],
  'WHY ERIDE': ['ERIDE क्यों', 'ERIDE KYUN'],
  'A fair fare, before you sit down.': ['सही किराया, बैठने से पहले।', 'Sahi kiraya, baithne se pehle.'],
  'Quiet, zero-emission e-rickshaws': ['शांत, बिना धुएँ वाले ई-रिक्शा', 'Shaant, bina dhuein wale e-rickshaw'],
  'Fare locked at booking, no surge': ['बुकिंग पर किराया तय, कोई सर्ज नहीं', 'Booking pe kiraya fix, koi surge nahi'],
  'Sharing seat: {a} up to {akm} km · {b} up to {bkm} km · +{c}/km after': [
    'शेयरिंग सीट: {akm} किमी तक {a} · {bkm} किमी तक {b} · उसके बाद +{c}/किमी',
    'Sharing seat: {akm} km tak {a} · {bkm} km tak {b} · uske baad +{c}/km',
  ],
  'Private ride: whole e-rickshaw for {n}× the seat fare': ['प्राइवेट राइड: पूरा ई-रिक्शा, सीट किराये का {n} गुना', 'Private ride: poora e-rickshaw, seat kiraye ka {n} guna'],
  'OTP check before every ride': ['हर राइड से पहले OTP जाँच', 'Har ride se pehle OTP check'],

  // ---- Booking --------------------------------------------------------------------------------
  'Plan your ride': ['अपनी राइड तय करें', 'Apni ride plan karo'],
  'Live GPS pickup with upfront fare.': ['GPS से पिकअप, किराया पहले से तय।', 'GPS se pickup, kiraya pehle se fix.'],
  'You already have a ride in progress. Finish or cancel it before booking another.': [
    'आपकी एक राइड पहले से चल रही है। दूसरी बुक करने से पहले उसे पूरा या रद्द करें।',
    'Aapki ek ride pehle se chal rahi hai. Nayi book karne se pehle use poora ya cancel karo.',
  ],
  'Pickup and drop should be different places.': ['पिकअप और ड्रॉप अलग जगह होने चाहिए।', 'Pickup aur drop alag jagah honi chahiye.'],
  'Choose your ride': ['अपनी राइड चुनें', 'Apni ride chuno'],
  '{a}/seat': ['{a}/सीट', '{a}/seat'],
  'Cheapest. Others going your way may join.': ['सबसे सस्ता। आपके रास्ते के और लोग साथ बैठ सकते हैं।', 'Sabse sasta. Aapke raaste ke aur log saath baith sakte hain.'],
  'Save {a}': ['{a} बचाएँ', '{a} bachao'],
  'Whole e-rickshaw, up to {n} people. Best for family, luggage, night.': [
    'पूरा ई-रिक्शा, {n} लोगों तक। परिवार, सामान और रात के लिए सबसे अच्छा।',
    'Poora e-rickshaw, {n} log tak. Family, saamaan aur raat ke liye best.',
  ],
  '{n} or more people?': ['{n} या ज़्यादा लोग?', '{n} ya zyada log?'],
  'Book Private for {a}': ['{a} में प्राइवेट बुक करें', '{a} mein Private book karo'],
  'Checking the road route…': ['सड़क का रास्ता देख रहे हैं…', 'Road ka raasta check kar rahe hain…'],
  'The driver may pick up and drop other passengers on the way. Pay in cash when you arrive.': [
    'ड्राइवर रास्ते में दूसरी सवारियाँ ले और छोड़ सकते हैं। पहुँचने पर नकद भुगतान करें।',
    'Driver raaste mein doosri sawari le aur chhod sakte hain. Pahunchne pe cash mein pay karo.',
  ],
  'No other passenger will be picked up. Pay in cash when you arrive.': [
    'कोई दूसरी सवारी नहीं बैठेगी। पहुँचने पर नकद भुगतान करें।',
    'Koi doosri sawari nahi baithegi. Pahunchne pe cash mein pay karo.',
  ],
  'Booking…': ['बुक हो रहा है…', 'Book ho raha hai…'],
  'Book Private · {a}': ['प्राइवेट बुक करें · {a}', 'Private book karo · {a}'],
  'Book Sharing · {a}': ['शेयरिंग बुक करें · {a}', 'Sharing book karo · {a}'],
  'Pickup location': ['पिकअप की जगह', 'Pickup ki jagah'],
  'Use my current location': ['मेरी अभी की लोकेशन लें', 'Meri abhi ki location lo'],
  'GPS pickup: {place}, {area}': ['GPS पिकअप: {place}, {area}', 'GPS pickup: {place}, {area}'],
  'Show map': ['नक्शा दिखाएँ', 'Map dikhao'],
  Seats: ['सीट', 'Seat'],
  'Searching places…': ['जगहें ढूँढ रहे हैं…', 'Jagah dhoondh rahe hain…'],
  'Place search is not available right now. Check your internet and try again.': [
    'अभी जगह नहीं ढूँढ पा रहे। इंटरनेट देखें और फिर कोशिश करें।',
    'Abhi jagah search nahi ho rahi. Internet check karke phir try karo.',
  ],
  'Keep typing to search all places…': ['सभी जगहें ढूँढने के लिए लिखते रहें…', 'Sab jagah search karne ke liye likhte raho…'],
  'No places found. Try another name or a nearby landmark.': ['कोई जगह नहीं मिली। दूसरा नाम या पास की कोई पहचान वाली जगह लिखें।', 'Koi jagah nahi mili. Doosra naam ya paas ka landmark likho.'],
  'Type a place, area or landmark.': ['जगह, इलाका या पहचान वाली जगह लिखें।', 'Jagah, area ya landmark likho.'],

  // ---- Tracking -------------------------------------------------------------------------------
  'Your ride': ['आपकी राइड', 'Aapki ride'],
  'Trip summary': ['ट्रिप का सार', 'Trip summary'],
  'Updated {when}': ['अपडेट: {when}', 'Update: {when}'],
  'Ride not available': ['राइड उपलब्ध नहीं', 'Ride available nahi'],
  'This trip is not on your account.': ['यह ट्रिप आपके अकाउंट में नहीं है।', 'Yeh trip aapke account mein nahi hai.'],
  'Book a ride': ['राइड बुक करें', 'Ride book karo'],
  'Book another ride': ['दूसरी राइड बुक करें', 'Doosri ride book karo'],
  'Sharing with {n} other passenger(s). The driver may stop for them on the way. Your fare stays {a}.': [
    '{n} और सवारी के साथ शेयरिंग। ड्राइवर रास्ते में उनके लिए रुक सकते हैं। आपका किराया {a} ही रहेगा।',
    '{n} aur sawari ke saath sharing. Driver raaste mein unke liye ruk sakte hain. Aapka kiraya {a} hi rahega.',
  ],
  'Sharing ride: the driver may pick up or drop other passengers on the way. Your fare stays {a}.': [
    'शेयरिंग राइड: ड्राइवर रास्ते में दूसरी सवारी ले या छोड़ सकते हैं। आपका किराया {a} ही रहेगा।',
    'Sharing ride: driver raaste mein doosri sawari le ya chhod sakte hain. Aapka kiraya {a} hi rahega.',
  ],
  'You may share the e-rickshaw with others going your way.': ['आपके रास्ते के दूसरे लोग भी साथ बैठ सकते हैं।', 'Aapke raaste ke doosre log bhi saath baith sakte hain.'],
  'The whole e-rickshaw is yours. No other passenger.': ['पूरा ई-रिक्शा आपका है। कोई दूसरी सवारी नहीं।', 'Poora e-rickshaw aapka hai. Koi doosri sawari nahi.'],
  'No driver yet. A private ride pays the driver more, so it is usually accepted faster.': [
    'अभी कोई ड्राइवर नहीं मिला। प्राइवेट राइड में ड्राइवर को ज़्यादा मिलता है, इसलिए वह जल्दी स्वीकार होती है।',
    'Abhi koi driver nahi mila. Private ride mein driver ko zyada milta hai, isliye jaldi accept hoti hai.',
  ],
  'Switching…': ['बदल रहे हैं…', 'Badal rahe hain…'],
  'Switch to Private · {a}': ['प्राइवेट करें · {a}', 'Private karo · {a}'],
  'Switch to Sharing · {a} (save {b})': ['शेयरिंग करें · {a} ({b} बचाएँ)', 'Sharing karo · {a} ({b} bachao)'],
  'Paid in cash to your driver.': ['ड्राइवर को नकद भुगतान किया।', 'Driver ko cash mein pay kiya.'],
  'You can book another e-rickshaw anytime.': ['आप कभी भी दूसरा ई-रिक्शा बुक कर सकते हैं।', 'Aap kabhi bhi doosra e-rickshaw book kar sakte ho.'],
  'Keep this screen open. Driver details appear here as soon as someone accepts.': [
    'यह स्क्रीन खुली रखें। ड्राइवर के स्वीकार करते ही उनकी जानकारी यहाँ दिखेगी।',
    'Yeh screen khuli rakho. Driver accept karte hi unki details yahan dikhengi.',
  ],
  'TRIP OTP': ['ट्रिप OTP', 'TRIP OTP'],
  'Share with your driver to start the ride.': ['राइड शुरू करने के लिए ड्राइवर को बताएँ।', 'Ride shuru karne ke liye driver ko batao.'],
  'Your driver': ['आपका ड्राइवर', 'Aapka driver'],
  'Cancel this ride?': ['यह राइड रद्द करें?', 'Yeh ride cancel karein?'],
  'Your driver is already on the way.': ['आपका ड्राइवर पहले से रास्ते में है।', 'Aapka driver pehle se raaste mein hai.'],
  'We will stop looking for a driver.': ['हम ड्राइवर ढूँढना बंद कर देंगे।', 'Hum driver dhoondhna band kar denge.'],
  'Why are you cancelling?': ['आप क्यों रद्द कर रहे हैं?', 'Aap kyun cancel kar rahe ho?'],
  'Driver is taking too long': ['ड्राइवर बहुत देर कर रहा है', 'Driver bahut der kar raha hai'],
  'Driver asked me to cancel': ['ड्राइवर ने रद्द करने को कहा', 'Driver ne cancel karne ko kaha'],
  'Could not contact the driver': ['ड्राइवर से बात नहीं हो पाई', 'Driver se baat nahi ho payi'],
  'Waiting too long for a driver': ['ड्राइवर का बहुत देर से इंतज़ार', 'Driver ka bahut der se intezaar'],
  'Booked by mistake': ['गलती से बुक हो गई', 'Galti se book ho gayi'],
  'Wrong pickup or drop location': ['गलत पिकअप या ड्रॉप', 'Galat pickup ya drop'],
  'Changed my plans': ['मेरा प्लान बदल गया', 'Mera plan badal gaya'],
  'Found another ride': ['दूसरी सवारी मिल गई', 'Doosri sawari mil gayi'],
  Other: ['अन्य', 'Kuch aur'],
  'Please write your reason': ['कृपया कारण लिखें', 'Please wajah likho'],
  'Add more details (optional)': ['और जानकारी लिखें (ज़रूरी नहीं)', 'Aur details likho (zaroori nahi)'],
  'Cancelling…': ['रद्द हो रहा है…', 'Cancel ho raha hai…'],
  'Yes, cancel': ['हाँ, रद्द करें', 'Haan, cancel karo'],
  'Keep ride': ['राइड रखें', 'Ride rakho'],
  'Cancel ride': ['राइड रद्द करें', 'Ride cancel karo'],
  'Live location not available': ['लाइव लोकेशन नहीं मिल रही', 'Live location nahi mil rahi'],
  'Connecting to your driver…': ['ड्राइवर से जुड़ रहे हैं…', 'Driver se jud rahe hain…'],
  "The driver's GPS is off or their app is closed. You can call them below.": [
    'ड्राइवर का GPS बंद है या ऐप बंद है। आप नीचे से उन्हें कॉल कर सकते हैं।',
    'Driver ka GPS band hai ya app band hai. Neeche se unhe call kar sakte ho.',
  ],
  'Getting the e-rickshaw position.': ['ई-रिक्शा की जगह देख रहे हैं।', 'E-rickshaw ki jagah dekh rahe hain.'],
  '{n} min': ['{n} मिनट', '{n} min'],
  'You have reached your drop': ['आप अपने ड्रॉप पर पहुँच गए', 'Aap apne drop pe pahunch gaye'],
  'Your driver is at the pickup point': ['ड्राइवर पिकअप पर पहुँच गए हैं', 'Driver pickup pe pahunch gaye hain'],
  'to your drop · {d} left': ['ड्रॉप तक · {d} बाकी', 'drop tak · {d} baaki'],
  'away · {d} from you': ['दूर · आपसे {d}', 'door · aapse {d}'],
  Distance: ['दूरी', 'Doori'],
  'Reach drop by': ['ड्रॉप पहुँचेंगे', 'Drop pahunchoge'],
  'Pickup by': ['पिकअप होगा', 'Pickup hoga'],
  Now: ['अभी', 'Abhi'],
  LIVE: ['लाइव', 'LIVE'],

  // ---- Rides list -----------------------------------------------------------------------------
  'Your rides': ['आपकी राइड्स', 'Aapki rides'],
  'Active trips and earlier e-rickshaw rides.': ['चल रही और पिछली ई-रिक्शा राइड्स।', 'Chal rahi aur pichli e-rickshaw rides.'],
  'No rides yet': ['अभी कोई राइड नहीं', 'Abhi koi ride nahi'],
  'Book an e-rickshaw and it will show up here.': ['ई-रिक्शा बुक करें, वह यहाँ दिखेगा।', 'E-rickshaw book karo, woh yahan dikhega.'],
  ACTIVE: ['चल रही', 'CHAL RAHI'],
  EARLIER: ['पिछली', 'PICHLI'],
  'to {place}': ['{place} तक', '{place} tak'],

  // ---- Captain home ---------------------------------------------------------------------------
  'Earned today': ['आज की कमाई', 'Aaj ki kamai'],
  'Trips today': ['आज के ट्रिप', 'Aaj ke trips'],
  'All trips': ['कुल ट्रिप', 'Kul trips'],
  'Vehicle pending': ['गाड़ी बाकी', 'Gaadi baaki'],
  'You are online': ['आप ऑनलाइन हैं', 'Aap online ho'],
  'You are offline': ['आप ऑफ़लाइन हैं', 'Aap offline ho'],
  'Go online': ['ऑनलाइन हों', 'Online ho jao'],
  'Go offline': ['ऑफ़लाइन हों', 'Offline ho jao'],
  'Documents are in review. You can go online after MTUK approves your partner application.': [
    'दस्तावेज़ जाँच में हैं। MTUK की मंज़ूरी के बाद आप ऑनलाइन हो सकेंगे।',
    'Documents jaanch mein hain. MTUK approve kare uske baad online ho sakoge.',
  ],
  'Riders nearby can request you. While online, your live location is shared with MTUK and traffic police.': [
    'पास की सवारियाँ आपको बुला सकती हैं। ऑनलाइन रहते हुए आपकी लाइव लोकेशन MTUK और ट्रैफ़िक पुलिस को दिखती है।',
    'Paas ki sawari aapko bula sakti hai. Online rehte hue aapki live location MTUK aur traffic police ko dikhti hai.',
  ],
  'You are hidden and your location is not shared. Go online to receive requests.': [
    'आप छिपे हुए हैं और लोकेशन शेयर नहीं हो रही। रिक्वेस्ट पाने के लिए ऑनलाइन हों।',
    'Aap chhupe hue ho aur location share nahi ho rahi. Request paane ke liye online ho jao.',
  ],
  'CURRENT TRIP': ['अभी का ट्रिप', 'ABHI KA TRIP'],
  'CURRENT TRIPS ({n})': ['अभी के ट्रिप ({n})', 'ABHI KE TRIPS ({n})'],
  '{a}/{b} seats filled': ['{a}/{b} सीट भरी', '{a}/{b} seat bhari'],
  '{a} to {b}': ['{a} से {b}', '{a} se {b}'],
  'Sharing requests': ['शेयरिंग रिक्वेस्ट', 'Sharing requests'],
  'Sharing request': ['शेयरिंग रिक्वेस्ट', 'Sharing request'],
  'New ride requests': ['नई राइड रिक्वेस्ट', 'Nayi ride requests'],
  'New ride request': ['नई राइड रिक्वेस्ट', 'Nayi ride request'],
  '{n} seat(s) free. Tap to pick up more passengers.': ['{n} सीट खाली। और सवारी लेने के लिए दबाएँ।', '{n} seat khaali. Aur sawari lene ke liye dabao.'],
  'Tap to see pickup, drop and fare.': ['पिकअप, ड्रॉप और किराया देखने के लिए दबाएँ।', 'Pickup, drop aur kiraya dekhne ke liye dabao.'],
  'Before you start': ['शुरू करने से पहले', 'Shuru karne se pehle'],
  'Ask the passenger for the trip OTP, then mark arrived, start, and complete. Cash is collected at the drop.': [
    'सवारी से ट्रिप OTP लें, फिर "पहुँच गया", "शुरू" और "पूरा" दबाएँ। नकद ड्रॉप पर लें।',
    'Sawari se trip OTP lo, phir "Pahunch gaya", "Shuru" aur "Poora" dabao. Cash drop pe lo.',
  ],

  // ---- Captain requests -----------------------------------------------------------------------
  'Listening for new trips near you.': ['पास के नए ट्रिप का इंतज़ार कर रहे हैं।', 'Paas ke naye trips ka intezaar kar rahe hain.'],
  'Go online to see nearby requests.': ['पास की रिक्वेस्ट देखने के लिए ऑनलाइन हों।', 'Paas ki requests dekhne ke liye online ho jao.'],
  'You are on a private ride. New requests will show after you finish it.': [
    'आप प्राइवेट राइड पर हैं। इसे पूरा करने के बाद नई रिक्वेस्ट दिखेंगी।',
    'Aap private ride pe ho. Ise poora karne ke baad nayi requests dikhengi.',
  ],
  'Sharing trip: {a} of {b} seats filled. Showing sharing requests that fit your {n} free seat(s).': [
    'शेयरिंग ट्रिप: {b} में से {a} सीट भरी। आपकी {n} खाली सीट के हिसाब से रिक्वेस्ट दिख रही हैं।',
    'Sharing trip: {b} mein se {a} seat bhari. Aapki {n} khaali seat ke hisaab se requests dikh rahi hain.',
  ],
  'Your e-rickshaw is full. Drop a passenger to get more sharing requests.': [
    'आपका ई-रिक्शा भर गया है। और रिक्वेस्ट के लिए किसी सवारी को उतारें।',
    'Aapka e-rickshaw full hai. Aur requests ke liye kisi sawari ko utaaro.',
  ],
  'Passengers cannot request you until you go online.': ['ऑनलाइन होने तक सवारी आपको नहीं बुला सकती।', 'Online hone tak sawari aapko nahi bula sakti.'],
  'No requests right now': ['अभी कोई रिक्वेस्ट नहीं', 'Abhi koi request nahi'],
  'Requests you can take with your current trip will appear here.': ['अभी के ट्रिप के साथ ली जा सकने वाली रिक्वेस्ट यहाँ दिखेंगी।', 'Is trip ke saath li ja sakne wali requests yahan dikhengi.'],
  'Stay online. New trips will appear here automatically.': ['ऑनलाइन रहें। नए ट्रिप यहाँ अपने आप दिखेंगे।', 'Online raho. Naye trips yahan apne aap dikhenge.'],
  '{d} away': ['{d} दूर', '{d} door'],
  'Requested {when}': ['रिक्वेस्ट: {when}', 'Request: {when}'],
  'Pickup {d}': ['पिकअप {d}', 'Pickup {d}'],
  'On your route': ['आपके रास्ते पर', 'Aapke raaste pe'],
  'Off your route': ['आपके रास्ते से हटकर', 'Aapke raaste se hatke'],
  'Trip: {km} km · about {n} min': ['ट्रिप: {km} किमी · लगभग {n} मिनट', 'Trip: {km} km · lagbhag {n} min'],
  Decline: ['मना करें', 'Mana karo'],
  Accept: ['स्वीकार करें', 'Accept karo'],
  'Accepting…': ['स्वीकार हो रहा है…', 'Accept ho raha hai…'],
  '✅ On your route · {a} of {b} seats free': ['✅ आपके रास्ते पर · {b} में से {a} सीट खाली', '✅ Aapke raaste pe · {b} mein se {a} seat khaali'],
  '👥 You can pick up more sharing passengers on the way.': ['👥 आप रास्ते में और शेयरिंग सवारी ले सकते हैं।', '👥 Raaste mein aur sharing sawari le sakte ho.'],
  '🔒 Whole e-rickshaw: no other passenger on this trip.': ['🔒 पूरा ई-रिक्शा: इस ट्रिप पर कोई दूसरी सवारी नहीं।', '🔒 Poora e-rickshaw: is trip pe koi doosri sawari nahi.'],
  '{km} km trip': ['{km} किमी ट्रिप', '{km} km trip'],
  '{name} · about {n} min': ['{name} · लगभग {n} मिनट', '{name} · lagbhag {n} min'],
  'This ride is no longer available.': ['यह राइड अब उपलब्ध नहीं है।', 'Yeh ride ab available nahi hai.'],

  // ---- Captain trip ---------------------------------------------------------------------------
  Trip: ['ट्रिप', 'Trip'],
  'No trip open': ['कोई ट्रिप नहीं', 'Koi trip nahi'],
  'Accept a request to start a ride.': ['राइड शुरू करने के लिए कोई रिक्वेस्ट स्वीकार करें।', 'Ride shuru karne ke liye koi request accept karo.'],
  'View requests': ['रिक्वेस्ट देखें', 'Requests dekho'],
  'Enter the 4-digit OTP from the passenger.': ['सवारी से 4 अंकों का OTP लेकर डालें।', 'Sawari se 4 digit ka OTP lekar daalo.'],
  'Next passenger · {name}': ['अगली सवारी · {name}', 'Agli sawari · {name}'],
  'Back to dashboard': ['डैशबोर्ड पर वापस', 'Dashboard pe wapas'],
  'PASSENGERS ON THIS TRIP · {a}/{b} SEATS': ['इस ट्रिप की सवारियाँ · {a}/{b} सीट', 'IS TRIP KI SAWARI · {a}/{b} SEAT'],
  'Next stops': ['अगले स्टॉप', 'Agle stop'],
  'Nearest first. Tap a stop to open that passenger.': ['सबसे पास वाला पहले। सवारी खोलने के लिए स्टॉप दबाएँ।', 'Sabse paas wala pehle. Sawari kholne ke liye stop dabao.'],
  'Pick up {name}': ['{name} को लें', '{name} ko lo'],
  'Drop {name}': ['{name} को छोड़ें', '{name} ko chhodo'],
  '{n} seat(s) free': ['{n} सीट खाली', '{n} seat khaali'],
  '{n} sharing request(s) nearby': ['पास में {n} शेयरिंग रिक्वेस्ट', 'Paas mein {n} sharing request'],
  'Find more passengers': ['और सवारी ढूँढें', 'Aur sawari dhoondho'],
  'Go online to pick up more passengers': ['और सवारी लेने के लिए ऑनलाइन हों', 'Aur sawari lene ke liye online ho jao'],
  View: ['देखें', 'Dekho'],
  'Phone not provided': ['फ़ोन नहीं दिया', 'Phone nahi diya'],
  'To drop': ['ड्रॉप तक', 'Drop tak'],
  'To pickup': ['पिकअप तक', 'Pickup tak'],
  'Verify passenger': ['सवारी की जाँच करें', 'Sawari verify karo'],
  'Ask the passenger for their 4-digit trip OTP before starting.': ['शुरू करने से पहले सवारी से 4 अंकों का OTP पूछें।', 'Shuru karne se pehle sawari se 4 digit ka OTP poochho.'],
  'Trip OTP': ['ट्रिप OTP', 'Trip OTP'],
  '4-digit code': ['4 अंकों का कोड', '4 digit code'],
  'Collect {a} in cash from the passenger.': ['सवारी से {a} नकद लें।', 'Sawari se {a} cash lo.'],

  // ---- Earnings -------------------------------------------------------------------------------
  'Cash collected from completed e-rickshaw trips.': ['पूरे हुए ट्रिप से मिला नकद।', 'Poore hue trips se mila cash.'],
  Today: ['आज', 'Aaj'],
  'This week': ['इस हफ़्ते', 'Is hafte'],
  'Last 7 days': ['पिछले 7 दिन', 'Pichle 7 din'],
  '{n} trip': ['{n} ट्रिप', '{n} trip'],
  '{n} trips': ['{n} ट्रिप', '{n} trips'],
  TRIPS: ['ट्रिप', 'TRIPS'],
  'Completed trips will show up here.': ['पूरे हुए ट्रिप यहाँ दिखेंगे।', 'Poore hue trips yahan dikhenge.'],

  // ---- Partner status / wrong app -------------------------------------------------------------
  'Complete your partner KYC': ['अपना पार्टनर KYC पूरा करें', 'Apna partner KYC poora karo'],
  'Fill the partner form and take a live photo. Pickup unlocks after admin approval.': [
    'पार्टनर फ़ॉर्म भरें और लाइव फ़ोटो लें। एडमिन की मंज़ूरी के बाद राइड मिलेंगी।',
    'Partner form bharo aur live photo lo. Admin approve kare uske baad rides milengi.',
  ],
  'Open partner form': ['पार्टनर फ़ॉर्म खोलें', 'Partner form kholo'],
  'Application not approved': ['आवेदन मंज़ूर नहीं हुआ', 'Application approve nahi hui'],
  'Your documents could not be verified.': ['आपके दस्तावेज़ सत्यापित नहीं हो सके।', 'Aapke documents verify nahi ho sake.'],
  'Apply again': ['फिर से आवेदन करें', 'Phir se apply karo'],
  'Documents in review': ['दस्तावेज़ जाँच में', 'Documents jaanch mein'],
  Approved: ['मंज़ूर', 'Approve ho gaya'],
  'Pull down to refresh and go online.': ['रिफ़्रेश करने के लिए नीचे खींचें और ऑनलाइन हों।', 'Refresh ke liye neeche kheencho aur online ho jao.'],
  'MESSAGES FROM MTUK': ['MTUK के संदेश', 'MTUK KE MESSAGE'],

  // ---- Safety (SOS, trip share, emergency contact) --------------------------------------------
  SOS: ['SOS', 'SOS'],
  'Share trip': ['ट्रिप शेयर करें', 'Trip share karo'],
  'Emergency help': ['आपातकालीन मदद', 'Emergency madad'],
  'Stay calm. Choose what you need. Your location is added to every message.': [
    'घबराएँ नहीं। जो चाहिए वह चुनें। हर संदेश में आपकी लोकेशन जुड़ जाएगी।',
    'Ghabrao mat. Jo chahiye woh chuno. Har message mein aapki location jud jayegi.',
  ],
  'Call Police (112)': ['पुलिस को कॉल करें (112)', 'Police ko call karo (112)'],
  'Ambulance (108)': ['एम्बुलेंस (108)', 'Ambulance (108)'],
  'Women helpline (1091)': ['महिला हेल्पलाइन (1091)', 'Mahila helpline (1091)'],
  'Send SOS to {name}': ['{name} को SOS भेजें', '{name} ko SOS bhejo'],
  'SMS with your live location': ['आपकी लोकेशन के साथ SMS', 'Aapki location ke saath SMS'],
  'Call {name}': ['{name} को कॉल करें', '{name} ko call karo'],
  'Call MTUK helpline': ['MTUK हेल्पलाइन पर कॉल करें', 'MTUK helpline pe call karo'],
  'Share location on WhatsApp / SMS': ['WhatsApp / SMS पर लोकेशन भेजें', 'WhatsApp / SMS pe location bhejo'],
  'Pick any app or person': ['कोई भी ऐप या व्यक्ति चुनें', 'Koi bhi app ya person chuno'],
  'Add an emergency contact': ['इमरजेंसी संपर्क जोड़ें', 'Emergency contact jodo'],
  'Family or a friend who gets your SOS': ['परिवार या दोस्त जिसे आपका SOS जाएगा', 'Family ya dost jise aapka SOS jayega'],
  Close: ['बंद करें', 'Band karo'],
  'Getting your location…': ['आपकी लोकेशन ले रहे हैं…', 'Aapki location le rahe hain…'],
  'EMERGENCY CONTACT': ['इमरजेंसी संपर्क', 'EMERGENCY CONTACT'],
  'This person gets your SOS message with your location. Kept only on this phone.': [
    'SOS दबाने पर इन्हें आपकी लोकेशन के साथ संदेश जाएगा। यह सिर्फ़ इसी फ़ोन में रहता है।',
    'SOS dabane pe inhe aapki location ke saath message jayega. Yeh sirf isi phone mein rehta hai.',
  ],
  Name: ['नाम', 'Naam'],
  'e.g. Papa, Ammi, Bhai': ['जैसे पापा, अम्मी, भाई', 'jaise Papa, Ammi, Bhai'],
  Save: ['सेव करें', 'Save karo'],
  Edit: ['बदलें', 'Badlo'],
  Remove: ['हटाएँ', 'Hatao'],
  Cancel: ['रद्द करें', 'Cancel'],
  'Enter a name.': ['नाम डालें।', 'Naam daalo.'],
  'Saved.': ['सेव हो गया।', 'Save ho gaya.'],
  'Could not open the dialer.': ['डायलर नहीं खुल सका।', 'Dialer nahi khul saka.'],
  'Could not open SMS.': ['SMS नहीं खुल सका।', 'SMS nahi khul saka.'],
  'Safety tools': ['सुरक्षा', 'Suraksha'],
  'Share your trip with family. In danger, press SOS.': ['अपना ट्रिप परिवार को भेजें। खतरे में SOS दबाएँ।', 'Apna trip family ko bhejo. Khatre mein SOS dabao.'],
  // Messages that leave the app (SMS / WhatsApp).
  'SOS! I need help. I am on an MTUK e-rickshaw ride.': ['SOS! मुझे मदद चाहिए। मैं MTUK ई-रिक्शा में हूँ।', 'SOS! Mujhe madad chahiye. Main MTUK e-rickshaw mein hoon.'],
  'SOS! I need help. I am an MTUK e-rickshaw captain on a trip.': ['SOS! मुझे मदद चाहिए। मैं MTUK ई-रिक्शा कैप्टन हूँ और ट्रिप पर हूँ।', 'SOS! Mujhe madad chahiye. Main MTUK e-rickshaw captain hoon aur trip pe hoon.'],
  'I am on an MTUK e-rickshaw ride.': ['मैं MTUK ई-रिक्शा में सफ़र कर रहा/रही हूँ।', 'Main MTUK e-rickshaw mein safar kar raha/rahi hoon.'],
  'I am on an MTUK e-rickshaw trip.': ['मैं MTUK ई-रिक्शा ट्रिप पर हूँ।', 'Main MTUK e-rickshaw trip pe hoon.'],
  'Alert MTUK team': ['MTUK टीम को अलर्ट भेजें', 'MTUK team ko alert bhejo'],
  'Alerting MTUK team…': ['MTUK टीम को अलर्ट भेज रहे हैं…', 'MTUK team ko alert bhej rahe hain…'],
  'They see your location on their screen right away': ['उन्हें आपकी लोकेशन तुरंत अपनी स्क्रीन पर दिखेगी', 'Unhe aapki location turant apni screen pe dikhegi'],
  'Could not reach MTUK. Check internet and tap again.': ['MTUK तक नहीं पहुँच सके। इंटरनेट देखें और फिर दबाएँ।', 'MTUK tak nahi pahunch sake. Internet check karke phir dabao.'],
  'MTUK team has your SOS and location. Stay on the line if you call.': [
    'MTUK टीम को आपका SOS और लोकेशन मिल गई है। कॉल करें तो लाइन पर बने रहें।',
    'MTUK team ko aapka SOS aur location mil gayi hai. Call karo toh line pe bane raho.',
  ],
  'Live tracking: {link}': ['लाइव ट्रैकिंग: {link}', 'Live tracking: {link}'],
  'My location now: {link}':['मेरी अभी की लोकेशन: {link}', 'Meri abhi ki location: {link}'],
  'Location not available.': ['लोकेशन नहीं मिली।', 'Location nahi mili.'],
  'Driver: {name}': ['ड्राइवर: {name}', 'Driver: {name}'],
  'Passenger: {name}': ['सवारी: {name}', 'Sawari: {name}'],
  'E-rickshaw number: {plate}': ['ई-रिक्शा नंबर: {plate}', 'E-rickshaw number: {plate}'],
  'Driver phone: {phone}': ['ड्राइवर का फ़ोन: {phone}', 'Driver ka phone: {phone}'],
  'From: {place}': ['कहाँ से: {place}', 'Kahan se: {place}'],
  'To: {place}': ['कहाँ तक: {place}', 'Kahan tak: {place}'],
  'Fare: {a}': ['किराया: {a}', 'Kiraya: {a}'],
  'Sent from MTUK Nagar Ride': ['MTUK Nagar Ride से भेजा गया', 'MTUK Nagar Ride se bheja gaya'],
};

let current: Lang = 'en';

function fill(text: string, vars?: Vars) {
  if (!vars) return text;
  return text.replace(/\{(\w+)\}/g, (match, key: string) => (key in vars ? String(vars[key]) : match));
}

// Translate outside React (helpers in data.ts, Alert texts). Inside components prefer useLang().t,
// which also re-renders the screen when the language changes.
export function tr(text: string, vars?: Vars) {
  const entry = current === 'en' ? undefined : dict[text];
  const chosen = entry ? entry[current === 'hi' ? 0 : 1] : text;
  return fill(chosen, vars);
}

export function currentLang() {
  return current;
}

// Locale for dates and times ("Mon", "3:05 pm").
export function dateLocale() {
  return current === 'hi' ? 'hi-IN' : 'en-IN';
}

type LangContextValue = {
  lang: Lang;
  // False until the saved choice is read; true once the user has picked a language at least once.
  chosen: boolean;
  loaded: boolean;
  setLang: (lang: Lang) => void;
  t: typeof tr;
};

const LangContext = createContext<LangContextValue>({
  lang: 'en',
  chosen: true,
  loaded: true,
  setLang: () => {},
  t: tr,
});

export function LanguageProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<{ lang: Lang; chosen: boolean; loaded: boolean }>({
    lang: 'en',
    chosen: false,
    loaded: false,
  });

  useEffect(() => {
    AsyncStorage.getItem(STORAGE_KEY)
      .then((saved) => {
        if (saved === 'en' || saved === 'hi' || saved === 'hinglish') {
          current = saved;
          setState({ lang: saved, chosen: true, loaded: true });
        } else {
          setState((value) => ({ ...value, loaded: true }));
        }
      })
      .catch(() => setState((value) => ({ ...value, loaded: true })));
  }, []);

  const setLang = useCallback((lang: Lang) => {
    current = lang;
    setState({ lang, chosen: true, loaded: true });
    AsyncStorage.setItem(STORAGE_KEY, lang).catch(() => {});
  }, []);

  // A new `t` per language, so memoised consumers notice the change.
  const value = useMemo<LangContextValue>(
    () => ({ ...state, setLang, t: (text: string, vars?: Vars) => tr(text, vars) }),
    [state, setLang],
  );

  return <LangContext.Provider value={value}>{children}</LangContext.Provider>;
}

export function useLang() {
  return useContext(LangContext);
}
