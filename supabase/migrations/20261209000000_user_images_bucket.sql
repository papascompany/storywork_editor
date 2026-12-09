-- 20261209000000_user_images_bucket
--
-- 편집기 사용자 사진 버킷 (ADR-0020). 드롭한 사진을 작품 JSON(base64) 대신 여기에 올리고 공개 URL 만 저장한다.
--
--   - 공개 읽기: public = true → /storage/v1/object/public/user-images/... 로 로그인 없이 읽힌다.
--     경로에 추측 불가 UUID 를 쓴다. 포즈·PDF 와 같은 모델. (PDF 엔진 허용 origin = Supabase URL 이라 추가 설정 불요)
--   - 쓰기: 서버(POST /api/uploads/image, service role)만. storage.objects 에 클라이언트 INSERT/UPDATE/DELETE
--     정책을 만들지 않는다 → anon/authenticated 키로는 쓸 수 없다(RLS 기본 거부).
--   - 버킷 단위 제한: 5MB, PNG/JPEG 만. 서버 검증(4MB·매직바이트·sharp 재인코딩)과 이중 방어.
--
-- 멱등: 이미 있으면 설정만 맞춘다.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('user-images', 'user-images', true, 5242880, ARRAY['image/png', 'image/jpeg'])
ON CONFLICT (id) DO UPDATE
SET public = EXCLUDED.public,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;
