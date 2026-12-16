// A long US-style new-patient intake, the kind a clinic pastes from its old
// software: ~105 questions in sections, a 40-condition checklist, and a
// consent written as one long paragraph. Invented clinic, invented wording;
// no real form or patient. Shared by the eval (tests/evals/forms) and the
// unit tests of splitAiFormSource.

const CONDITIONS = [
  'Arthritis', 'Asthma', 'Anemia', 'Back surgery', 'Broken bones', 'Cancer', 'Chest pain', 'Concussion',
  'Diabetes', 'Dizziness', 'Epilepsy / seizures', 'Fainting', 'Fibromyalgia', 'Gout', 'Headaches', 'Heart attack',
  'Heart murmur', 'Hepatitis', 'High blood pressure', 'Low blood pressure', 'Hernia', 'Jaw pain (TMJ)', 'Kidney disease', 'Migraines',
  'Multiple sclerosis', 'Numbness or tingling', 'Osteoporosis', 'Pacemaker', 'Pinched nerve', 'Pregnancy', 'Rheumatoid arthritis', 'Ringing in the ears',
  'Scoliosis', 'Sciatica', 'Sleep problems', 'Stroke', 'Thyroid problems', 'Ulcers', 'Vision problems', 'Whiplash',
]

export const LONG_INTAKE_CONDITIONS = CONDITIONS

export const LONG_INTAKE = `DEMO SPINE & WELLNESS - NEW PATIENT HEALTH HISTORY

Please complete every section. Your answers help us understand your health and plan your care. All information is confidential.

PATIENT INFORMATION
First name:
Last name:
Preferred name:
Date of birth:
Sex:  Male / Female / Prefer not to say
Street address:
City:
State:
ZIP:
Mobile phone:
Email:
Occupation:
Employer:
Marital status:  Single / Married / Divorced / Widowed
Number of children:
Emergency contact name:
Emergency contact phone:
Who referred you to our office?

INSURANCE
Do you have health insurance?  Yes / No
Insurance company:
Member ID:
Group number:
Name of policy holder:
Policy holder's date of birth:
Is this visit related to a work injury?  Yes / No
Is this visit related to an auto accident?  Yes / No
Date of the accident:

REASON FOR TODAY'S VISIT
What is your main complaint?
When did it start?
How did it start?  Gradually / Suddenly / After an injury / Not sure
Have you had this problem before?  Yes / No
Is it getting:  Better / Worse / The same
How often do you feel it?  Constantly / Frequently / Occasionally / Rarely
Rate your pain right now (0 = none, 10 = worst):
Rate your pain at its worst (0-10):
Rate your pain at its best (0-10):
Describe the pain:  Sharp / Dull / Burning / Aching / Throbbing / Shooting / Stabbing
Does the pain travel anywhere? Where?
What makes it worse?
What makes it better?
Is it worse in the:  Morning / Afternoon / Evening / Night
Does it wake you up at night?  Yes / No
Who else have you seen for this problem?
What treatment have you had for it?
Have you had X-rays, an MRI or a CT scan for it?  Yes / No
Where and when?

HOW IT AFFECTS YOUR DAILY LIFE
Does it affect your sleep?  Not at all / A little / A lot
Does it affect your work?  Not at all / A little / A lot
Does it affect exercise or sports?  Not at all / A little / A lot
Does it affect housework?  Not at all / A little / A lot
Does it affect driving?  Not at all / A little / A lot
Does it affect sitting for long?  Not at all / A little / A lot
Does it affect lifting children or groceries?  Not at all / A little / A lot
What would you like to be able to do again?

PAST HEALTH HISTORY
Please tick every condition you have now or have had in the past:
${CONDITIONS.map((c) => `[ ] ${c}`).join('\n')}
Other conditions not listed above:
List any surgeries and the year:
List any hospital stays and the year:
List any broken bones and the year:
Have you been in a car accident before?  Yes / No
Have you had a serious fall?  Yes / No
Have you had a sports injury?  Yes / No
List all medications you take:
List any supplements or vitamins you take:
Are you allergic to any medication?  Yes / No
Which ones?
Are you allergic to latex?  Yes / No
Women: are you pregnant or could you be?  Yes / No / Not applicable
Date of your last physical exam:
Name of your primary care doctor:

FAMILY HISTORY
Has anyone in your family had: Arthritis / Cancer / Diabetes / Heart disease / Scoliosis / Stroke / Osteoporosis
Which family member?

LIFESTYLE
How many hours do you sleep a night?
What position do you sleep in?  Back / Side / Stomach
How old is your mattress?
How many days a week do you exercise?
What kind of exercise do you do?
How many hours a day do you sit?
How many hours a day are you on a phone or computer?
Do you smoke?  Yes / No / I used to
How many cigarettes a day?
Do you drink alcohol?  Never / Occasionally / Weekly / Daily
How many cups of coffee or energy drinks a day?
How many glasses of water a day?
How would you rate your stress level (0-10)?
How would you rate your diet?  Poor / Fair / Good / Excellent
Do you wear orthotics or arch supports?  Yes / No
Is your work mostly:  Sitting / Standing / Lifting / Driving / Mixed

YOUR GOALS FOR CARE
What are your goals for your care with us?  Relief of pain / Correct the cause / Prevent future problems / Better overall health
How soon would you like to see results?
Is there anything else you want us to know?

CONSENT TO CHIROPRACTIC CARE
I understand that chiropractic care involves the examination and adjustment of the spine and other joints by hand or with an instrument, and that it may also include soft-tissue work, exercises and advice. I have been told that, as with any health care, there are some risks: the most common are soreness or stiffness for a day or two after an adjustment, and rare complications have been reported. I have been able to ask questions about my care and they were answered to my satisfaction. I understand that I can stop care at any time. I agree that the office may contact me by phone, text or email about my appointments. I certify that the information I have given above is complete and true to the best of my knowledge, and I will tell the office if it changes.

I have read and agree to the above.
Patient signature:
Date:
Parent or guardian signature (if the patient is under 18):`
