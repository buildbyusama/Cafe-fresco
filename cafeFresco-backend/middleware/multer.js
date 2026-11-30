const multer = require('multer');
const path = require('path');
const imageStore = require('../services/storage');

// Images are kept in memory and handed to the storage service: Cloudinary when CLOUDINARY_URL is set
// (always the case on Vercel, whose disk is read-only), otherwise /public/images on a local machine.

// File filter (only allow images)
const fileFilter = (req, file, cb) => {
    const allowedTypes = /jpeg|jpg|png|gif|webp/;
    const isValidType = allowedTypes.test(path.extname(file.originalname).toLowerCase()) && allowedTypes.test(file.mimetype);

    if (isValidType) {
        cb(null, true);
    } else {
        cb(new Error("Only images are allowed (jpeg, jpg, png, gif, webp)"), false);
    }
};

const maxMb = () => Number(process.env.UPLOAD_MAX_MB || 2);

// upload('product' | 'category' | 'user'): reads the optional "image" field and sets req.file.storedUrl
const upload = (type) => {
    return (req, res, next) => {
        multer({
            storage: multer.memoryStorage(),
            limits: { fileSize: maxMb() * 1024 * 1024 },
            fileFilter: fileFilter
        }).single('image')(req, res, (err) => {
            if (err) {
                const message = err.code === 'LIMIT_FILE_SIZE' ? `Image is too large (max ${maxMb()} MB)` : err.message;
                return res.status(400).json({ message });
            }
            if (!req.file) return next();
            const folder = type === 'product' || type === 'category' ? type : 'user';
            imageStore
                .save(req.file.buffer, { folder, ext: path.extname(req.file.originalname).slice(1).toLowerCase() || 'jpg' })
                .then((url) => {
                    // req.file.storedUrl is what routes save on the document
                    req.file.storedUrl = url;
                    req.file.buffer = null; // free the memory
                    // If the handler ends in an error, delete the image it just stored (no orphans)
                    const json = res.json.bind(res);
                    res.json = (body) => {
                        if (res.statusCode >= 400) imageStore.remove(url);
                        return json(body);
                    };
                    next();
                })
                .catch((e) => {
                    console.error('Image upload to storage failed:', e.message);
                    res.status(502).json({ message: 'Could not store the image. Please try again.' });
                });
        });
    };
};

module.exports = upload;
