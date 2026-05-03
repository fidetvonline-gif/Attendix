-- Supabase SQL Schema for Attendix

-- 1. Create Tables

-- Students Table
CREATE TABLE public.students (
    id UUID PRIMARY KEY, -- We use the UUID generated during WebAuthn registration
    name TEXT NOT NULL,
    matric_no TEXT UNIQUE NOT NULL,
    department TEXT,
    session_year TEXT,
    semester TEXT,
    programme TEXT,
    year_of_study TEXT,
    notes TEXT,
    credential_id TEXT UNIQUE NOT NULL, -- WebAuthn credential ID
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- Classes Table
CREATE TABLE public.classes (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    course_name TEXT NOT NULL,
    department TEXT DEFAULT 'All',
    session_year TEXT,
    semester TEXT,
    programme TEXT,
    year_of_study TEXT,
    lecturer_id UUID REFERENCES auth.users(id) ON DELETE CASCADE NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- Sessions Table
CREATE TABLE public.sessions (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    class_id UUID REFERENCES public.classes(id) ON DELETE CASCADE NOT NULL,
    start_time TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
    end_time TIMESTAMP WITH TIME ZONE,
    is_active BOOLEAN DEFAULT true NOT NULL,
    latitude DOUBLE PRECISION,
    longitude DOUBLE PRECISION,
    location_accuracy DOUBLE PRECISION,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- Attendance Table
CREATE TABLE public.attendance (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    session_id UUID REFERENCES public.sessions(id) ON DELETE CASCADE NOT NULL,
    student_id UUID REFERENCES public.students(id) ON DELETE CASCADE NOT NULL,
    timestamp TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
    latitude DOUBLE PRECISION,
    longitude DOUBLE PRECISION,
    location_accuracy DOUBLE PRECISION,
    status TEXT DEFAULT 'present' NOT NULL,
    is_manual_override BOOLEAN DEFAULT false NOT NULL,
    override_reason TEXT,
    override_note TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
    UNIQUE(session_id, student_id) -- Prevent double check-ins
);

-- Student Enrollments Table
CREATE TABLE public.student_enrollments (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    student_id UUID REFERENCES public.students(id) ON DELETE CASCADE NOT NULL,
    class_id UUID REFERENCES public.classes(id) ON DELETE CASCADE NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
    UNIQUE(student_id, class_id)
);

-- 2. Enable Row Level Security (RLS)
ALTER TABLE public.students ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.classes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attendance ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.student_enrollments ENABLE ROW LEVEL SECURITY;

-- 3. Create RLS Policies

-- Student Enrollments: Anyone can read, anyone can insert/delete (simplified for demo)
CREATE POLICY "Enable read access for all users" ON public.student_enrollments FOR SELECT USING (true);
CREATE POLICY "Enable insert access for all users" ON public.student_enrollments FOR INSERT WITH CHECK (true);
CREATE POLICY "Enable delete access for all users" ON public.student_enrollments FOR DELETE USING (true);

-- Students: Anyone can read and insert (for registration)
CREATE POLICY "Enable read access for all users" ON public.students FOR SELECT USING (true);
CREATE POLICY "Enable insert access for all users" ON public.students FOR INSERT WITH CHECK (true);

-- Classes: Lecturers can read their own classes, students can read all (for check-in)
CREATE POLICY "Enable read access for all users" ON public.classes FOR SELECT USING (true);
CREATE POLICY "Enable insert for authenticated users only" ON public.classes FOR INSERT TO authenticated WITH CHECK (auth.uid() = lecturer_id);

-- Sessions: Anyone can read, only authenticated lecturers can manage their own
CREATE POLICY "Enable read access for all users" ON public.sessions FOR SELECT USING (true);
CREATE POLICY "Enable insert for authenticated users only" ON public.sessions FOR INSERT TO authenticated WITH CHECK (
    EXISTS (
        SELECT 1 FROM public.classes 
        WHERE id = class_id AND lecturer_id = auth.uid()
    )
);
CREATE POLICY "Enable update for session owners only" ON public.sessions FOR UPDATE TO authenticated USING (
    EXISTS (
        SELECT 1 FROM public.classes 
        WHERE id = class_id AND lecturer_id = auth.uid()
    )
);

-- Attendance: Anyone can insert (students checking in), anyone can read (lecturer dashboard)
CREATE POLICY "Enable read access for all users" ON public.attendance FOR SELECT USING (true);
CREATE POLICY "Enable insert access for all users" ON public.attendance FOR INSERT WITH CHECK (true);

-- 4. Enable Realtime for Attendance Table
-- Go to Database -> Replication -> Enable for 'attendance' table in Supabase Dashboard
