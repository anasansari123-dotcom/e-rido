import type { ImageSourcePropType } from 'react-native';

// Company profile shown on the in-app About screen. Keep in sync with the website's About page.
export const companyAbout = {
  name: 'M-TUK Innovations',
  tagline: 'Innovation That Moves India.',
  paragraphs: [
    'M-TUK Innovations is an emerging technology-driven venture committed to transforming local mobility, transportation, logistics, and digital services through innovative, affordable, and customer-centric solutions.',
    'Our focus is on leveraging technology to connect customers with local transport operators, businesses, and service providers through smart digital platforms. We aim to simplify everyday transportation, improve service accessibility, support local entrepreneurs, and create new business and employment opportunities, particularly in Tier-2 and Tier-3 cities.',
  ],
  mission:
    'To develop innovative, accessible, and technology-enabled solutions that simplify everyday mobility and digital services, empower local businesses and entrepreneurs, enhance customer convenience, and create sustainable livelihood opportunities across India.',
  vision:
    'To become a trusted innovation-driven venture that transforms local mobility and digital services across India, making technology accessible to every city and community.',
  coreFocus: [
    { label: 'Smart Local Mobility Solutions', icon: 'navigate-outline' },
    { label: 'Technology-Enabled Transportation', icon: 'hardware-chip-outline' },
    { label: 'Hyperlocal Logistics and Delivery', icon: 'cube-outline' },
    { label: 'Digital Platforms and Services', icon: 'phone-portrait-outline' },
    { label: 'Local Entrepreneurship and Employment Generation', icon: 'people-outline' },
  ] as const,
};

export const founders: { name: string; photo: ImageSourcePropType }[] = [
  { name: 'Mr. Mukul Jain', photo: require('../assets/team/mukul-jain.jpg') },
  { name: 'Mr. Prashant Tomar', photo: require('../assets/team/prashant-tomar.jpg') },
  { name: 'Mr. Mohd Anas', photo: require('../assets/team/mohd-anas.jpg') },
];
